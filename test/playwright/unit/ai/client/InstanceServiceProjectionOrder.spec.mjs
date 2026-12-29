
import {setup} from '../../../setup.mjs';

const appName = 'InstanceServiceProjectionOrderTest';

setup({
    neoConfig: {
        unitTestMode: true
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import assert             from 'node:assert/strict';
import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import ComponentManager   from '../../../../../src/manager/Component.mjs'; // binds Neo.getComponent + registers components
import InstanceManager    from '../../../../../src/manager/Instance.mjs';  // binds Neo.get + registers instances
import InstanceService    from '../../../../../src/ai/client/InstanceService.mjs';
import Store              from '../../../../../src/data/Store.mjs';
import SearchFilter       from '../../../../../src/collection/SearchFilter.mjs';
import TreeStore          from '../../../../../src/data/TreeStore.mjs';
import TransactionService from '../../../../../src/ai/TransactionService.mjs';
import WriteGuard         from '../../../../../src/ai/WriteGuard.mjs';

// Neo.ai.client.InstanceService captures a filters/sorters write on a collection together with the visible
// order evidence (Neo.collection.Base#captureProjectionOrder), because re-deriving membership from the
// unfiltered mirror cannot reproduce an order a since-replaced sorter produced — Store#sort replaces the
// sorters, so the reader's seen order survives only as the items arrangement. The replay restores that exact
// sequence (Neo.collection.Base#restoreProjectionOrder) after the re-applied set re-derives membership.
// An attributed writer is promised this reversibility: when the inverse or the order evidence cannot be
// captured (an initial-index Symbol sorter property, a function-bearing filter), the write is refused BEFORE
// any mutation instead of returning a silent success without history. These tests drive a real Store through
// the write-path with a real TransactionService + WriteGuard and the same handleRequest stub the undo spec uses.

const ID    = {agentId: 'agent-a', sessionId: 'sess-a'};
const OTHER = {agentId: 'agent-b', sessionId: 'sess-b'};

/**
 * Checks every position, reporting the first mismatch instead of stopping at a count-only comparison.
 * @param {Array} actual
 * @param {Array} expected
 * @param {String} label
 */
const checkOrder = (actual, expected, label) => {
    let first = -1,
        wrong = 0;

    for (let i = 0; i < expected.length; i++) {
        if (actual[i] !== expected[i]) {
            wrong++;
            first < 0 && (first = i)
        }
    }

    assert.equal(actual.length, expected.length, `${label} length`);
    assert.equal(wrong, 0, `${label}: ${wrong} wrong, first ${first}: ${actual[first]} != ${expected[first]}`)
};

/**
 * The deterministic large fixture: 100000 rows with a status cycle and a value distribution that
 * makes the visible order under the active sorters non-derivable from membership alone.
 * @returns {{healthy: Object[], opening: Number[], ranked: Number[], rows: Object[]}}
 */
const largeFixture = () => {
    const rows = Array.from({length: 100000}, (_, i) => {
        const id = (i * 7919 + 71) % 100000 + 1;
        return {id, status: ['healthy', 'queued', 'paused', 'offline'][id % 4], value: Math.floor(id / 4) % 73}
    });
    const opening = rows.map(row => row.id);
    const healthy = rows.filter(row => row.status === 'healthy');
    const ranked  = healthy.slice().sort((a, b) => b.value - a.value).map(row => row.id);

    return {healthy, opening, ranked, rows}
};

test.describe('Neo.ai.client.InstanceService — reversible projection order', () => {
    let client, service, stores, transactionService;

    test.beforeEach(() => {
        transactionService = Neo.create(TransactionService);

        client = {
            transactionService,
            writeGuard   : Neo.create(WriteGuard),
            // mirrors Neo.ai.Client#handleRequest: snake_case tool -> camelCase service method, threading the context
            handleRequest: (method, params, ctx) => service[Neo.snakeToCamel(method)](params, ctx)
        };

        service = Neo.create(InstanceService, {client});
        stores  = []
    });

    test.afterEach(() => {
        stores.splice(0).reverse().forEach(store => store.destroy());
        service.client.writeGuard.destroy();
        service.destroy();
        transactionService.destroy()
    });

    const createStore = (autoInitRecords, data, extra={}) => {
        const store = Neo.create(Store, {
            autoInitRecords,
            model: {fields: [
                {name: 'id',     type: 'Integer'},
                {name: 'status', type: 'String'},
                {name: 'tie',    type: 'Integer'},
                {name: 'value',  type: 'Integer'},
                {name: 'note',   type: 'String'}
            ]},
            data,
            ...extra
        });

        stores.push(store);
        return store
    };

    const createTreeStore = (data, extra={}) => {
        const store = Neo.create(TreeStore, {
            keyProperty: 'id',
            model      : {fields: [
                {name: 'id',       type: 'String'},
                {name: 'parentId', type: 'String'},
                {name: 'text',     type: 'String'},
                {name: 'isLeaf',   type: 'Boolean'},
                {name: 'collapsed',type: 'Boolean'}
            ]},
            data,
            ...extra
        });

        stores.push(store);
        return store
    };

    // The issue's three-row control: identical values for the second sort key, so the visible order is not
    // derivable from the active sorters alone
    const threeRows = () => [1, 2, 3].map(id => ({
        id, status: id === 2 ? 'queued' : 'healthy', tie: 7, value: 7, note: 'original'
    }));
    const ids       = store => store.getRange().map(row => row.id);
    const mirrorIds = store => (store.allItems || store).getRange().map(row => row.id);
    const write     = (store, properties, context=ID) => service.setInstanceProperties({id: store.id, properties}, context);
    const stack     = () => transactionService.stackOf({id: ID});

    const recordEvents = store => {
        const log = [];

        for (const name of ['filter', 'sort', 'load', 'mutate']) {
            store.on(name, data => log.push({
                name,
                count : store.count,
                ids   : ids(store),
                mirror: mirrorIds(store),
                data
            }))
        }

        return log
    };

    const eventNames = log => log.map(entry => entry.name);

    const liveFilters = () => Neo.manager.Instance.items.filter(item =>
        item.className === 'Neo.collection.Filter' && !item.isDestroyed
    );

    const liveSorters = () => Neo.manager.Instance.items.filter(item =>
        item.className === 'Neo.collection.Sorter' && !item.isDestroyed
    );

    for (const autoInitRecords of [false, true]) {
        test(`undo restores the exact visible order after a filter-only write (autoInitRecords: ${autoInitRecords})`, async () => {
            const store = createStore(autoInitRecords, threeRows());
            await store.ready();

            store.filters = [{property: 'status', value: 'healthy'}];
            store.sort({property: 'id', direction: 'DESC'});
            store.sort({property: 'tie', direction: 'ASC'});

            // The second sort replaced the id sorter; [3, 1] survives only as the items arrangement
            expect(store.sorters.map(sorter => sorter.property)).toEqual(['tie']);
            expect(ids(store)).toEqual([3, 1]);
            const mirror = mirrorIds(store);
            const log    = recordEvents(store);

            const edit = write(store, {filters: [{property: 'status', value: 'queued'}]});

            expect(edit.success).toBe(true);
            expect(ids(store)).toEqual([2]);
            expect(mirrorIds(store)).toEqual(mirror);
            expect(eventNames(log)).toEqual(['filter']);
            expect(log[0]).toMatchObject({count: 1, ids: [2], mirror});

            log.length = 0;
            expect((await service.undo({}, ID)).undone).toBe(true);
            expect(ids(store)).toEqual([3, 1]);
            expect(mirrorIds(store)).toEqual(mirror);
            expect(eventNames(log)).toEqual(['filter']);
            expect(log[0]).toMatchObject({count: 2, ids: [3, 1], mirror});

            // Redo re-applies the write and its captured post-write order, and the cycle stays reversible
            log.length = 0;
            expect((await service.redo({}, ID)).redone).toBe(true);
            expect(ids(store)).toEqual([2]);
            expect(mirrorIds(store)).toEqual(mirror);
            expect(eventNames(log)).toEqual(['filter']);

            log.length = 0;
            expect((await service.undo({}, ID)).undone).toBe(true);
            expect(ids(store)).toEqual([3, 1]);
            expect(mirrorIds(store)).toEqual(mirror);
            expect(eventNames(log)).toEqual(['filter'])
        });

        test(`undo restores the exact visible order clearSorters() retained (autoInitRecords: ${autoInitRecords})`, async () => {
            const store = createStore(autoInitRecords, threeRows());
            await store.ready();

            store.filters = [{property: 'status', value: 'healthy'}];
            store.sort({property: 'id', direction: 'DESC'});
            store.sort({property: 'tie', direction: 'ASC'});
            store.clearSorters();

            // Clearing the sorters keeps its normal behaviour: the visible order stays, no sorter is active
            expect(store.sorters).toHaveLength(0);
            expect(ids(store)).toEqual([3, 1]);
            const mirror = mirrorIds(store);

            const edit = write(store, {filters: [{property: 'status', value: 'queued'}]});

            expect(edit.success).toBe(true);
            expect(ids(store)).toEqual([2]);
            expect(mirrorIds(store)).toEqual(mirror);

            expect((await service.undo({}, ID)).undone).toBe(true);
            expect(ids(store)).toEqual([3, 1]);
            expect(mirrorIds(store)).toEqual(mirror)
        });

        test(`undo restores the exact visible order after a sort-only write (autoInitRecords: ${autoInitRecords})`, async () => {
            const store = createStore(autoInitRecords, threeRows());
            await store.ready();

            expect(ids(store)).toEqual([1, 2, 3]);
            const log = recordEvents(store);

            const edit = write(store, {sorters: [{property: 'id', direction: 'DESC'}]});

            expect(edit.success).toBe(true);
            expect(ids(store)).toEqual([3, 2, 1]);
            // Without a filter there is no separate allItems mirror; the visible Store is the population.
            expect(store.allItems).toBeNull();
            expect(mirrorIds(store)).toEqual([3, 2, 1]);
            expect(eventNames(log)).toEqual(['load', 'sort']);

            log.length = 0;
            expect((await service.undo({}, ID)).undone).toBe(true);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(mirrorIds(store)).toEqual([1, 2, 3]);
            expect(store.sorters).toHaveLength(0);
            expect(eventNames(log)).toEqual(['load', 'sort']);

            log.length = 0;
            expect((await service.redo({}, ID)).redone).toBe(true);
            expect(ids(store)).toEqual([3, 2, 1]);
            expect(mirrorIds(store)).toEqual([3, 2, 1]);
            expect(eventNames(log)).toEqual(['load', 'sort'])
        })
    }

    for (const autoInitRecords of [false, true]) {
        for (const keyOrder of ['filters-first', 'sorters-first']) {
            test(`a combined write publishes only its final projection (${autoInitRecords}, ${keyOrder})`, async () => {
                const store = createStore(autoInitRecords, threeRows());
                await store.ready();

                const properties = keyOrder === 'filters-first'
                    ? {filters: [{property: 'status', value: 'healthy'}], sorters: [{property: 'id', direction: 'DESC'}]}
                    : {sorters: [{property: 'id', direction: 'DESC'}], filters: [{property: 'status', value: 'healthy'}]};
                const log = recordEvents(store);

                expect(write(store, properties).success).toBe(true);
                expect(ids(store)).toEqual([3, 1]);
                expect(mirrorIds(store)).toEqual([1, 2, 3]);
                expect(eventNames(log)).toEqual(['filter']);
                expect(log[0]).toMatchObject({count: 2, ids: [3, 1], mirror: [1, 2, 3]});
                expect(Neo.get(store.id)).toBe(store);
                expect(stack().committed).toHaveLength(1);
                expect(stack().committed[0].ops).toHaveLength(1);

                log.length = 0;
                expect((await service.undo({}, ID)).undone).toBe(true);
                expect(ids(store)).toEqual([1, 2, 3]);
                expect(mirrorIds(store)).toEqual([1, 2, 3]);
                expect(eventNames(log)).toEqual(['filter']);
                expect(log[0]).toMatchObject({count: 3, ids: [1, 2, 3], mirror: [1, 2, 3]});

                log.length = 0;
                expect((await service.redo({}, ID)).redone).toBe(true);
                expect(ids(store)).toEqual([3, 1]);
                expect(mirrorIds(store)).toEqual([1, 2, 3]);
                expect(eventNames(log)).toEqual(['filter']);
                expect(log[0]).toMatchObject({count: 2, ids: [3, 1], mirror: [1, 2, 3]})
            })
        }
    }

    test('Redo restores a multi-row endpoint, not only a single visible row', async () => {
        const store = createStore(false, threeRows());
        await store.ready();

        store.filters = [{property: 'status', value: 'healthy'}];
        store.sort({property: 'id', direction: 'DESC'});
        store.sort({property: 'tie', direction: 'ASC'});

        const mirror = mirrorIds(store);
        expect(write(store, {filters: []}).success).toBe(true);
        expect(ids(store)).toEqual([1, 2, 3]);
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(ids(store)).toEqual([3, 1]);
        expect((await service.redo({}, ID)).redone).toBe(true);
        expect(ids(store)).toEqual([1, 2, 3]);
        expect(mirrorIds(store)).toEqual(mirror)
    });

    test('a combined write is refused before any mutation when a sorter property is the initial-index Symbol', async () => {
        const store = createStore(false, Array.from({length: 64}, (_, i) => ({
            id: i + 1, status: i % 4 === 0 ? 'queued' : 'healthy', tie: 7, value: 7, note: 'original'
        })));
        await store.ready();

        store.sort({}); // Store#sort without a direction supplies the initial-index Symbol sorter

        const before = ids(store),
              mirror = mirrorIds(store),
              log    = recordEvents(store),
              result = write(store, {
                  filters: [{property: 'status', value: 'healthy'}],
                  sorters: [{property: 'id', direction: 'DESC'}]
              });

        expect(result.success).toBe(false);
        expect(result.reason).toMatch(/^inverse-unavailable/);
        expect(ids(store)).toEqual(before);                                        // no mutation
        expect(mirrorIds(store)).toEqual(mirror);
        expect(store.filters).toHaveLength(0);                                     // no filter applied
        expect(log).toHaveLength(0);                                               // no publication
        expect(stack().committed).toHaveLength(0);                                // no history consumed

        // The retry succeeds once the uncapturable sorter is gone, and captures a usable inverse
        store.clearSorters();
        const opening  = ids(store),
              retryLog = recordEvents(store),
              retry    = write(store, {
                  filters: [{property: 'status', value: 'healthy'}],
                  sorters: [{property: 'id', direction: 'DESC'}]
              });
        const expected = opening.filter(id => id % 4 !== 1).sort((a, b) => b - a);

        expect(retry.success).toBe(true);
        expect(ids(store)).toEqual(expected);
        expect(mirrorIds(store)).toEqual(opening);
        expect(eventNames(retryLog)).toEqual(['filter']);
        expect(retryLog[0]).toMatchObject({ids: expected, mirror: opening});
        expect(stack().committed).toHaveLength(1);

        retryLog.length = 0;
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(ids(store)).toEqual(opening);
        expect(mirrorIds(store)).toEqual(opening);
        expect(store.filters).toHaveLength(0);
        expect(store.sorters).toHaveLength(0);
        expect(eventNames(retryLog)).toEqual(['filter'])
    });

    test('a function-filter refusal preserves identity and publishes nothing even for an equivalent replacement', async () => {
        const originalPredicate = ({item}) => item.status !== 'healthy';
        const store             = createStore(false,
            Array.from({length: 64}, (_, i) => ({id: i + 1, status: i % 4 === 0 ? 'queued' : 'healthy', tie: 7})),
            {filters: [{filterBy: originalPredicate}]}
        );
        await store.ready();

        const originalFilter = store.filters[0],
              before         = ids(store),
              mirror         = mirrorIds(store),
              log            = recordEvents(store),
              // A different function with the same selection must not make an IDs-only assertion pass.
              replacement    = ({item}) => item.status !== 'healthy',
              result         = write(store, {filters: [{filterBy: replacement}]});

        expect(result.success).toBe(false);
        expect(result.reason).toMatch(/^inverse-unavailable/);
        expect(ids(store)).toEqual(before);
        expect(mirrorIds(store)).toEqual(mirror);
        expect(store.filters).toHaveLength(1);
        expect(store.filters[0]).toBe(originalFilter);
        expect(store.filters[0].filterBy).toBe(originalPredicate);
        expect(log).toHaveLength(0);
        expect(stack().committed).toHaveLength(0)
    });

    test('an ordinary local status filter stays the positive control: it captures and undoes', async () => {
        const store = createStore(false, Array.from({length: 64}, (_, i) => ({
            id: i + 1, status: i % 4 === 0 ? 'queued' : 'healthy', tie: 7
        })));
        await store.ready();

        const result = write(store, {filters: [{property: 'status', value: 'healthy'}]});

        expect(result.success).toBe(true);
        expect(store.count).toBe(48);
        expect(stack().committed).toHaveLength(1);
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(store.count).toBe(64)
    });

    test('an unattributed legacy projection write keeps the best-effort path (no refusal)', async () => {
        const store = createStore(false, Array.from({length: 64}, (_, i) => ({
            id: i + 1, status: i % 4 === 0 ? 'queued' : 'healthy', tie: 7
        })));
        await store.ready();

        store.sort({}); // the uncapturable Symbol sorter must not refuse a write that promises no undo

        const result = service.setInstanceProperties({id: store.id, properties: {filters: [{property: 'status', value: 'healthy'}]}});

        expect(result.success).toBe(true);
        expect(store.count).toBe(48);
        expect(stack().committed).toHaveLength(0)
    });

    test('missing flat order evidence refuses as inverse-order-unavailable before mutation', async () => {
        const store = createStore(false, threeRows());
        await store.ready();

        const before = ids(store),
              mirror = mirrorIds(store),
              log    = recordEvents(store);
        store.captureProjectionOrder = () => null;

        const result = write(store, {filters: [{property: 'status', value: 'healthy'}]});

        expect(result).toEqual({success: false, reason: `inverse-order-unavailable: ${store.id}`});
        expect(ids(store)).toEqual(before);
        expect(mirrorIds(store)).toEqual(mirror);
        expect(log).toHaveLength(0);
        expect(stack().committed).toHaveLength(0);

        // Removing the bypass restores the positive path: the same write then captures, publishes and undoes.
        delete store.captureProjectionOrder;
        expect(write(store, {filters: [{property: 'status', value: 'healthy'}]}).success).toBe(true);
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(ids(store)).toEqual(before)
    });

    test('a restore-hook bypass cannot acknowledge an order contradicted by the live projection', async () => {
        const store = createStore(false, threeRows());
        await store.ready();

        store.filters = [{property: 'status', value: 'healthy'}];
        store.sort({property: 'id', direction: 'DESC'});
        store.sort({property: 'tie', direction: 'ASC'});
        expect(write(store, {filters: [{property: 'status', value: 'queued'}]}).success).toBe(true);

        const before = stack(),
              log    = recordEvents(store);
        store.restoreProjectionOrder = () => false;

        const result = await service.undo({}, ID);

        expect(result.undone).toBe(false);
        expect(result.reason).toMatch(/stale-projection-order/);
        expect(ids(store)).toEqual([2]);
        expect(log).toHaveLength(0);
        expect(stack()).toEqual(before);

        delete store.restoreProjectionOrder;
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(ids(store)).toEqual([3, 1])
    });

    test('TreeStore explicitly opts out of flat capture and refuses before touching structural items', async () => {
        const store = createTreeStore([
            {id: 'file', text: 'File', isLeaf: false, collapsed: true},
            {id: 'file-open', text: 'Open', isLeaf: true, parentId: 'file'},
            {id: 'about', text: 'About', isLeaf: true}
        ]);
        await store.ready();

        const before = store._items.slice(),
              log    = recordEvents(store),
              result = write(store, {filters: [{property: 'id', value: 'about'}]});

        expect(store.captureProjectionOrder()).toBeNull();
        expect(result).toEqual({success: false, reason: `inverse-order-unavailable: ${store.id}`});
        expect(store._items).toEqual(before);
        expect(log).toHaveLength(0);
        expect(stack().committed).toHaveLength(0)
    });

    test('one captured row is reordered ahead of trailing newly visible rows', async () => {
        const store = createStore(false, threeRows());
        await store.ready();

        const log = recordEvents(store);
        expect(store.restoreProjectionOrder([2], true)).toBe(true);
        expect(ids(store)).toEqual([2, 1, 3]);
        expect(log).toHaveLength(0)
    });

    test('a pre-mutation refusal releases a newly acquired hold for a second writer', async () => {
        const store = createStore(false, threeRows());
        await store.ready();
        store.sort({});

        const first = write(store, {filters: [{property: 'status', value: 'healthy'}]});
        expect(first.success).toBe(false);
        expect(first.reason).toMatch(/^inverse-unavailable/);
        expect(client.writeGuard.heldLocks()).toHaveLength(0);

        let second;
        expect(() => {second = write(store, {autoSort: false}, OTHER)}).not.toThrow();
        expect(second.success).toBe(true);
        expect(store.autoSort).toBe(false);
        expect(client.writeGuard.heldLocks().map(lock => lock.agentId)).toEqual([OTHER.agentId])
    });

    test('an adopted-endpoint over-budget refusal rolls back silently and preserves rule identity', async () => {
        const store = createStore(false, threeRows(), {
            filters: [{property: 'status', value: 'queued'}],
            sorters: [{property: 'id', direction: 'DESC'}]
        });
        await store.ready();

        const originalFilter = store.filters[0],
              originalSorter = store.sorters[0],
              before         = ids(store),
              mirror         = mirrorIds(store),
              filtersBefore  = new Set(liveFilters()),
              log            = recordEvents(store);
        transactionService.maxOpPayloadBytes = 400;

        const properties = {filters: [
            {property: 'status', value: 'queued'},
            {property: 'status', value: 'healthy'}
        ]};
        const result = write(store, properties);

        expect(result.success).toBe(false);
        expect(result.reason).toBe(`inverse-over-budget: ${store.id}`);
        expect(ids(store)).toEqual(before);
        expect(mirrorIds(store)).toEqual(mirror);
        expect(store.filters).toHaveLength(1);
        expect(store.filters[0]).toBe(originalFilter);
        expect(store.sorters[0]).toBe(originalSorter);
        expect(originalFilter.isDestroyed).not.toBe(true);
        expect(originalSorter.isDestroyed).not.toBe(true);
        expect(log).toHaveLength(0);
        expect(stack().committed).toHaveLength(0);
        expect(liveFilters().filter(filter => !filtersBefore.has(filter))).toEqual([]);

        // Capacity is genuinely available on retry; the same normalized write then succeeds and remains reversible.
        transactionService.maxOpPayloadBytes = 1000;
        const retryLog = recordEvents(store);
        expect(write(store, properties).success).toBe(true);
        expect(ids(store)).toEqual([]);
        expect(mirrorIds(store)).toEqual(mirror);
        expect(eventNames(retryLog)).toEqual(['filter']);
        expect(stack().committed).toHaveLength(1);
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(ids(store)).toEqual(before);
        expect(mirrorIds(store)).toEqual(mirror)
    });

    test('UTF-8 measurement counts encoded bytes rather than UTF-16 code units', () => {
        expect(TransactionService.utf8Bytes('é')).toBe(2);
        expect(TransactionService.utf8Bytes('😀')).toBe(4)
    });

    test('UTF-8 over-budget inverses refuse without mutation for ASCII, accented and supplementary text', async () => {
        for (const value of ['x'.repeat(65537), 'é'.repeat(33000), '😀'.repeat(20000)]) {
            const store = createStore(false, [
                {id: 1, status: value, tie: 7, value: 7, note: 'original'},
                {id: 2, status: 'queued', tie: 7, value: 7, note: 'original'}
            ]);
            await store.ready();
            store.filters = [{property: 'status', value}];

            const original = store.filters[0],
                  before   = ids(store),
                  mirror   = mirrorIds(store),
                  log      = recordEvents(store),
                  result   = write(store, {filters: [{property: 'status', value: 'healthy'}]});

            expect(result.success).toBe(false);
            expect(result.reason).toBe(`inverse-over-budget: ${store.id}`);
            expect(ids(store)).toEqual(before);
            expect(mirrorIds(store)).toEqual(mirror);
            expect(store.filters[0]).toBe(original);
            expect(store.filters[0].value).toBe(value);
            expect(log).toHaveLength(0);
            expect(stack().committed).toHaveLength(0);
            store.destroy();
            stores.splice(stores.indexOf(store), 1)
        }
    });

    test('a second write in a full named batch refuses before mutation and leaves a committable first op', async () => {
        const store = createStore(false, threeRows());
        await store.ready();
        transactionService.maxOpsPerTransaction = 1;
        await service.beginTransaction({name: 'bounded'}, ID);

        const first = write(store, {filters: [{property: 'status', value: 'healthy'}]});
        expect(first.success).toBe(true);
        const before = ids(store),
              mirror = mirrorIds(store),
              log    = recordEvents(store);

        const second = write(store, {sorters: [{property: 'id', direction: 'DESC'}]});
        expect(second).toEqual({success: false, reason: `inverse-over-budget: ${store.id}`});
        expect(ids(store)).toEqual(before);
        expect(mirrorIds(store)).toEqual(mirror);
        expect(log).toHaveLength(0);
        expect(stack().open.ops).toHaveLength(1);
        expect(await service.commitTransaction({}, ID)).toEqual({committed: true, txId: 'batch:bounded', ops: 1});
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(ids(store)).toEqual([1, 2, 3])
    });

    test('a named projection batch with different input fields undoes and redoes as one unit', async () => {
        const store = createStore(false, [1, 2, 3, 4].map(id => ({
            id, status: id % 2 ? 'healthy' : 'queued', tie: 7, value: 7, note: 'original'
        })));
        await store.ready();
        const opening = ids(store);
        await service.beginTransaction({name: 'projection-chain'}, ID);

        expect(write(store, {filters: [{property: 'status', value: 'healthy'}]}).success).toBe(true);
        expect(write(store, {sorters: [{property: 'value', direction: 'DESC'}]}).success).toBe(true);
        expect(await service.commitTransaction({}, ID)).toEqual({committed: true, txId: 'batch:projection-chain', ops: 2});
        expect(ids(store)).toEqual([1, 3]);

        const undo = await service.undo({}, ID);
        expect(undo).toMatchObject({undone: true, reverted: 2});
        expect(ids(store)).toEqual(opening);
        expect(mirrorIds(store)).toEqual(opening);
        expect(stack().committed).toHaveLength(0);
        expect(stack().redo).toHaveLength(1);

        const redoLog = recordEvents(store),
              redo    = await service.redo({}, ID);
        expect(redo).toMatchObject({redone: true, reapplied: 2});
        expect(ids(store)).toEqual([1, 3]);
        expect(mirrorIds(store)).toEqual(opening);
        expect(eventNames(redoLog)).toEqual(['filter', 'load', 'sort']);
        expect(stack().committed).toHaveLength(1);
        expect(stack().redo).toHaveLength(0)
    });

    test('chain-wide preflight refuses a later sort-input change before Redo publishes', async () => {
        const store = createStore(false, [1, 2, 3, 4].map(id => ({
            id, status: id % 2 ? 'healthy' : 'queued', tie: 7, value: 7, note: 'original'
        })));
        await store.ready();
        const opening = ids(store);
        await service.beginTransaction({name: 'projection-chain-stale'}, ID);
        expect(write(store, {filters: [{property: 'status', value: 'healthy'}]}).success).toBe(true);
        expect(write(store, {sorters: [{property: 'value', direction: 'DESC'}]}).success).toBe(true);
        expect(await service.commitTransaction({}, ID)).toEqual({committed: true, txId: 'batch:projection-chain-stale', ops: 2});
        expect((await service.undo({}, ID)).undone).toBe(true);

        store.updateRows([{key: 4, values: {value: 2}}]);
        const before = stack(),
              log    = recordEvents(store),
              result = await service.redo({}, ID);

        expect(result.redone).toBe(false);
        expect(result.reason).toBe(`stale-projection-input: value: ${store.id}`);
        expect(ids(store)).toEqual(opening);
        expect(mirrorIds(store)).toEqual(opening);
        expect(log).toHaveLength(0);
        expect(stack()).toEqual(before);

        store.updateRows([{key: 4, values: {value: 7}}]);
        expect((await service.redo({}, ID)).redone).toBe(true);
        expect(ids(store)).toEqual([1, 3]);
        expect(mirrorIds(store)).toEqual(opening)
    });

    test('a hidden-row sort-input change refuses Undo and restoring the input permits retry', async () => {
        const store = createStore(false, threeRows());
        await store.ready();
        store.filters = [{property: 'status', value: 'healthy'}];
        store.sort({property: 'id', direction: 'DESC'});
        store.sort({property: 'value', direction: 'DESC'});
        expect(ids(store)).toEqual([3, 1]);
        expect(write(store, {filters: [{property: 'status', value: 'queued'}]}).success).toBe(true);

        store.updateRows([{key: 3, values: {value: 2}}]);
        const before = stack(),
              log    = recordEvents(store),
              result = await service.undo({}, ID);

        expect(result.undone).toBe(false);
        expect(result.reason).toBe(`stale-projection-input: value: ${store.id}`);
        expect(ids(store)).toEqual([2]);
        expect(mirrorIds(store)).toEqual([1, 2, 3]);
        expect(log).toHaveLength(0);
        expect(stack()).toEqual(before);

        store.updateRows([{key: 3, values: {value: 7}}]);
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(ids(store)).toEqual([3, 1])
    });

    test('a same-key replacement invalidates membership evidence instead of acknowledging Undo', async () => {
        const store = createStore(false, threeRows());
        await store.ready();
        store.filters = [{property: 'status', value: 'healthy'}];
        store.sort({property: 'id', direction: 'DESC'});
        store.sort({property: 'value', direction: 'DESC'});
        expect(write(store, {filters: [{property: 'status', value: 'queued'}]}).success).toBe(true);

        store.remove(3);
        store.add({id: 3, status: 'healthy', tie: 7, value: 7, note: 'replacement'});
        const before = stack(),
              log    = recordEvents(store),
              result = await service.undo({}, ID);

        expect(result.undone).toBe(false);
        expect(result.reason).toMatch(/^stale-projection-(membership|order):/);
        expect(ids(store)).toEqual([2]);
        expect(log).toHaveLength(0);
        expect(stack()).toEqual(before)
    });

    test('ordinary hydration preserves membership and an unrelated note survives Undo', async () => {
        const store = createStore(false, threeRows());
        await store.ready();
        store.filters = [{property: 'status', value: 'healthy'}];
        store.sort({property: 'id', direction: 'DESC'});
        store.sort({property: 'value', direction: 'DESC'});
        expect(write(store, {filters: [{property: 'status', value: 'queued'}]}).success).toBe(true);

        store.get(3); // hydrates the hidden raw row and transfers its membership proof
        store.updateRows([{key: 3, values: {note: 'later'}}]);

        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(ids(store)).toEqual([3, 1]);
        expect(store.getRow(3).note).toBe('later')
    });

    test('a synchronous listener during a forward write survives without success or history', async () => {
        const store = createStore(false, threeRows());
        await store.ready();

        const listener = () => {
            if (store.filters[0]?.value === 'healthy') {
                store.filters = [{property: 'status', value: 'queued'}]
            }
        };
        store.on('filter', listener);

        const result = write(store, {filters: [{property: 'status', value: 'healthy'}]});
        expect(result.success).toBe(false);
        expect(result.applied).toBe(true);
        expect(result.reason).toMatch(/^stale-projection-/);
        expect(ids(store)).toEqual([2]);
        expect(store.filters[0].value).toBe('queued');
        expect(stack().committed).toHaveLength(0);
        store.un('filter', listener)
    });

    test('a synchronous listener during replay is reported as applied and the cursor stays for retry', async () => {
        const store = createStore(false, threeRows());
        await store.ready();
        store.filters = [{property: 'status', value: 'healthy'}];
        store.sort({property: 'id', direction: 'DESC'});
        store.sort({property: 'tie', direction: 'ASC'});
        expect(write(store, {filters: [{property: 'status', value: 'queued'}]}).success).toBe(true);

        const listener = () => {
            if (store.filters[0]?.value === 'healthy') {
                store.filters = [{property: 'status', value: 'queued'}]
            }
        };
        store.on('filter', listener);
        const before = stack(),
              result = await service.undo({}, ID);

        expect(result.undone).toBe(false);
        expect(result.applied).toBe(true);
        expect(result.reason).toMatch(/^undo-denied: stale-projection-/);
        expect(ids(store)).toEqual([2]);
        expect(store.filters[0].value).toBe('queued');
        expect(stack()).toEqual(before);

        store.un('filter', listener);
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(ids(store)).toEqual([3, 1])
    });

    test('a newly created mirror inherits an already-suspended Store state', async () => {
        const store = createStore(false, threeRows());
        await store.ready();
        store.suspendEvents = true;
        const log = recordEvents(store);

        expect(write(store, {filters: [{property: 'status', value: 'healthy'}]}).success).toBe(true);
        expect(store.suspendEvents).toBe(true);
        expect(store.allItems.suspendEvents).toBe(true);
        expect(log).toHaveLength(0)
    });

    for (const autoInitRecords of [false, true]) {
        for (const keyOrder of ['filters-first', 'sorters-first']) {
            test(`the 100k primary case checks every position (${autoInitRecords}, ${keyOrder})`, async () => {
                test.setTimeout(180000);
                const {opening, ranked, rows} = largeFixture();
                const store                   = createStore(autoInitRecords, rows);
                await store.ready();

                const properties = keyOrder === 'filters-first'
                    ? {filters: [{property: 'status', value: 'healthy'}], sorters: [{property: 'value', direction: 'DESC'}]}
                    : {sorters: [{property: 'value', direction: 'DESC'}], filters: [{property: 'status', value: 'healthy'}]};
                let expectedVisible = opening,
                    expectedMirror  = opening;
                const log = [];
                for (const name of ['filter', 'sort', 'load']) {
                    store.on(name, () => {
                        checkOrder(ids(store), expectedVisible, `${autoInitRecords}/${keyOrder}/${name} visible`);
                        checkOrder(mirrorIds(store), expectedMirror, `${autoInitRecords}/${keyOrder}/${name} mirror`);
                        log.push({name, count: store.count, first: store.getAt(0)?.id, last: store.getAt(store.count - 1)?.id})
                    })
                }

                expectedVisible = ranked;
                expect(write(store, properties).success).toBe(true);
                checkOrder(ids(store), ranked, `${autoInitRecords}/${keyOrder} write`);
                checkOrder(mirrorIds(store), opening, `${autoInitRecords}/${keyOrder} write mirror`);
                expect(store.getAt(0).id).toBe(ranked[0]);
                expect(store.getAt(store.count - 1).id).toBe(ranked.at(-1));
                expect(eventNames(log)).toEqual(['filter']);

                log.length = 0;
                expectedVisible = opening;
                expect((await service.undo({}, ID)).undone).toBe(true);
                checkOrder(ids(store), opening, `${autoInitRecords}/${keyOrder} undo`);
                checkOrder(mirrorIds(store), opening, `${autoInitRecords}/${keyOrder} undo mirror`);
                expect(eventNames(log)).toEqual(['filter']);

                log.length = 0;
                expectedVisible = ranked;
                expect((await service.redo({}, ID)).redone).toBe(true);
                checkOrder(ids(store), ranked, `${autoInitRecords}/${keyOrder} redo`);
                checkOrder(mirrorIds(store), opening, `${autoInitRecords}/${keyOrder} redo mirror`);
                expect(eventNames(log)).toEqual(['filter'])
            })
        }

        test(`the 100k separate filter and sort actions check each intermediate step (autoInitRecords: ${autoInitRecords})`, async () => {
            test.setTimeout(180000);
            const {healthy, opening, ranked, rows} = largeFixture();
            const healthyOpening                   = healthy.map(row => row.id);
            const store                            = createStore(autoInitRecords, rows);
            await store.ready();

            let expectedVisible = opening,
                expectedMirror  = opening;
            const log = [];
            for (const name of ['filter', 'sort', 'load']) {
                store.on(name, () => {
                    checkOrder(ids(store), expectedVisible, `${autoInitRecords}/separate/${name} visible`);
                    checkOrder(mirrorIds(store), expectedMirror, `${autoInitRecords}/separate/${name} mirror`);
                    log.push({name})
                })
            }

            expectedVisible = healthyOpening;
            expect(write(store, {filters: [{property: 'status', value: 'healthy'}]}).success).toBe(true);
            checkOrder(ids(store), healthyOpening, `${autoInitRecords} separate filter`);
            expect(eventNames(log)).toEqual(['filter']);

            log.length = 0;
            expectedVisible = ranked;
            expect(write(store, {sorters: [{property: 'value', direction: 'DESC'}]}).success).toBe(true);
            checkOrder(ids(store), ranked, `${autoInitRecords} separate sort`);
            checkOrder(mirrorIds(store), opening, `${autoInitRecords} separate sort mirror`);
            expect(eventNames(log)).toEqual(['load', 'sort']);

            log.length = 0;
            expectedVisible = healthyOpening;
            expect((await service.undo({}, ID)).undone).toBe(true);
            checkOrder(ids(store), healthyOpening, `${autoInitRecords} separate sort undo`);
            expect(eventNames(log)).toEqual(['load', 'sort']);

            log.length = 0;
            expectedVisible = ranked;
            expect((await service.redo({}, ID)).redone).toBe(true);
            checkOrder(ids(store), ranked, `${autoInitRecords} separate sort redo`);

            log.length = 0;
            expectedVisible = healthyOpening;
            expect((await service.undo({}, ID)).undone).toBe(true);
            expectedVisible = opening;
            expect((await service.undo({}, ID)).undone).toBe(true);
            checkOrder(ids(store), opening, `${autoInitRecords} separate filter undo`);
            checkOrder(mirrorIds(store), opening, `${autoInitRecords} separate filter undo mirror`)
        })
    }

    test('a sort-then-filter batch undoes as one unit with the exact opening order', async () => {
        const store = createStore(false, threeRows());
        await store.ready();

        const opening = ids(store);
        await service.beginTransaction({name: 'sort-filter'}, ID);

        expect(write(store, {sorters: [{property: 'id', direction: 'DESC'}]}).success).toBe(true);
        expect(ids(store)).toEqual([3, 2, 1]);
        expect(write(store, {filters: [{property: 'status', value: 'healthy'}]}).success).toBe(true);
        expect(ids(store)).toEqual([3, 1]);
        expect(await service.commitTransaction({}, ID)).toEqual({committed: true, txId: 'batch:sort-filter', ops: 2});

        // The filter write created the mirror from the sorted items, so the mirror order legitimately differs
        // between chain steps; the replay must still acknowledge the undo and restore the opening order.
        const undo = await service.undo({}, ID);
        expect(undo).toMatchObject({undone: true, reverted: 2});
        expect(ids(store)).toEqual(opening);
        expect(mirrorIds(store)).toEqual(opening);
        expect(store.sorters).toHaveLength(0);
        expect(store.filters).toHaveLength(0);
        expect(stack().committed).toHaveLength(0);
        expect(stack().redo).toHaveLength(1);

        expect((await service.redo({}, ID)).redone).toBe(true);
        expect(ids(store)).toEqual([3, 1]);
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(ids(store)).toEqual(opening)
    });

    test('a sort-filter-sort batch undoes as one unit with the exact opening order', async () => {
        const store = createStore(false, [1, 2, 3, 4].map(id => ({
            id, status: id % 2 ? 'healthy' : 'queued', tie: 7, value: 7, note: 'original'
        })));
        await store.ready();

        const opening = ids(store);
        await service.beginTransaction({name: 'sort-filter-sort'}, ID);

        expect(write(store, {sorters: [{property: 'id', direction: 'DESC'}]}).success).toBe(true);
        expect(ids(store)).toEqual([4, 3, 2, 1]);
        expect(write(store, {filters: [{property: 'status', value: 'healthy'}]}).success).toBe(true);
        expect(ids(store)).toEqual([3, 1]);
        expect(write(store, {sorters: [{property: 'id', direction: 'ASC'}]}).success).toBe(true);
        expect(ids(store)).toEqual([1, 3]);
        expect(await service.commitTransaction({}, ID)).toEqual({committed: true, txId: 'batch:sort-filter-sort', ops: 3});

        const undo = await service.undo({}, ID);
        expect(undo).toMatchObject({undone: true, reverted: 3});
        expect(ids(store)).toEqual(opening);
        expect(mirrorIds(store)).toEqual(opening);
        expect(store.sorters).toHaveLength(0);
        expect(store.filters).toHaveLength(0);
        expect(stack().committed).toHaveLength(0);
        expect(stack().redo).toHaveLength(1);

        expect((await service.redo({}, ID)).redone).toBe(true);
        expect(ids(store)).toEqual([1, 3]);
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(ids(store)).toEqual(opening)
    });

    test('Undo refuses when a live sorter configuration contradicts the captured order', async () => {
        const store = createStore(false, threeRows());
        await store.ready();

        store.sort({property: 'id', direction: 'ASC'});
        expect(ids(store)).toEqual([1, 2, 3]);

        expect(write(store, {filters: [{property: 'status', value: 'queued'}]}).success).toBe(true);
        expect(ids(store)).toEqual([2]);

        // The live sorter flips outside the service; a single visible row keeps its order, so the captured
        // input values and the single-row source order still pass — only the rule configuration contradicts.
        store.sort({property: 'id', direction: 'DESC'});
        expect(ids(store)).toEqual([2]);

        const before = stack(),
              result = await service.undo({}, ID);

        expect(result.undone).toBe(false);
        expect(result.reason).toBe(`stale-property: ${store.id}.sorters`);
        expect(ids(store)).toEqual([2]);
        expect(stack()).toEqual(before);

        // Restoring the captured configuration permits the retry.
        store.sort({property: 'id', direction: 'ASC'});
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(ids(store)).toEqual([1, 2, 3])
    });

    test('a sweep during publication cannot report success without history', async () => {
        const store = createStore(false, threeRows());
        await store.ready();
        await service.beginTransaction({name: 'swept'}, ID);

        const listener = () => transactionService.sweep({id: ID});
        store.on('filter', listener);

        const result = write(store, {filters: [{property: 'status', value: 'healthy'}]});
        store.un('filter', listener);

        expect(result.success).toBe(false);
        expect(result.applied).toBe(true);
        expect(result.reason).toMatch(/^inverse-unavailable/);
        expect(ids(store)).toEqual([1, 3]);        // the mutation stayed applied
        expect(stack().committed).toHaveLength(0); // no reachable history
        expect(stack().open).toBeNull()
    });

    test('archive replay reports a truthful partial status when a later op refuses', async () => {
        const store = createStore(false, threeRows());
        await store.ready();

        transactionService.maxOpPayloadBytes = 600;

        const ops = [
            {forward: {tool: 'set_instance_properties', args: {id: store.id, properties: {filters: [{property: 'status', value: 'healthy'}]}}}},
            {forward: {tool: 'set_instance_properties', args: {id: store.id, properties: {filters: [{property: 'status', value: 'x'.repeat(500)}]}}}}
        ];

        const result = await service.replayTransaction({archiveId: 'archive-1', ops}, ID);

        expect(result.replayed).toBe(false);
        expect(result.applied).toBe(1);
        expect(result.reason).toMatch(/^replay-denied: inverse-over-budget/);
        expect(result.ops).not.toBe(2);
        expect(ids(store)).toEqual([1, 3]);        // the first op stayed applied
        expect(stack().committed).toHaveLength(0); // the partial replay transaction was aborted
        expect(stack().open).toBeNull()
    });

    test('a sorter normalization throw cleans up created sorters and restores the Store page', async () => {
        const store = createStore(false, threeRows());
        await store.ready();

        store.currentPage = 3;

        const sortersBefore = new Set(liveSorters()),
              log           = recordEvents(store);
        let error = null;

        try {
            write(store, {
                filters: [{property: 'status', value: 'healthy'}],
                sorters: [{property: 'id', direction: 'DESC'}, {className: 'Neo.collection.UnknownSorter'}]
            });
        } catch (caught) {
            error = caught
        }

        expect(error).toBeInstanceOf(Error);
        expect(liveSorters().filter(sorter => !sortersBefore.has(sorter))).toEqual([]);
        expect(store.currentPage).toBe(3);
        expect(store.sorters).toHaveLength(0);
        expect(store.filters).toHaveLength(0);
        expect(ids(store)).toEqual([1, 2, 3]);
        expect(log).toHaveLength(0);
        expect(stack().committed).toHaveLength(0)
    });

    test('a throwing publication listener leaves the rejection carrying the applied status', async () => {
        const store = createStore(false, threeRows());
        await store.ready();

        const listener = () => { throw new Error('publish boom') };
        store.on('filter', listener);

        let error = null;

        try {
            write(store, {filters: [{property: 'status', value: 'healthy'}]});
        } catch (caught) {
            error = caught
        } finally {
            store.un('filter', listener)
        }

        expect(error).toBeInstanceOf(Error);
        expect(error.message).toBe('publish boom');
        expect(error.applied).toBe(true);
        expect(ids(store)).toEqual([1, 3]);        // the projection really changed
        expect(stack().committed).toHaveLength(0) // no history was committed for it
    })

    test('archive replay counts a refusing op that already published as applied', async () => {
        const first  = createStore(false, threeRows());
        const second = createStore(false, threeRows());
        await first.ready();
        await second.ready();

        // The second op publishes its filter change, then a listener mutates the projection, so the write
        // refuses with applied:true after both Stores changed.
        const listener = () => {
            if (second.filters[0]?.value === 'healthy') {
                second.filters = [{property: 'status', value: 'queued'}]
            }
        };
        second.on('filter', listener);

        const ops = [
            {forward: {tool: 'set_instance_properties', args: {id: first.id,  properties: {filters: [{property: 'status', value: 'healthy'}]}}}},
            {forward: {tool: 'set_instance_properties', args: {id: second.id, properties: {filters: [{property: 'status', value: 'healthy'}]}}}}
        ];

        const result = await service.replayTransaction({archiveId: 'archive-refusing-published', ops}, ID);
        second.un('filter', listener);

        expect(result.replayed).toBe(false);
        expect(result.applied).toBe(2);             // the first op plus the refusing op that published
        expect(result.reason).toMatch(/^replay-denied: stale-projection-/);
        expect(ids(first)).toEqual([1, 3]);         // both Stores really changed
        expect(ids(second)).toEqual([2]);
        expect(stack().committed).toHaveLength(0);  // the partial replay transaction was aborted
        expect(stack().open).toBeNull()
    });

    test('archive replay preserves the applied count when an op throws after publishing', async () => {
        const first  = createStore(false, threeRows());
        const second = createStore(false, threeRows());
        await first.ready();
        await second.ready();

        const listener = () => { throw new Error('publish boom') };
        second.on('filter', listener);

        const ops = [
            {forward: {tool: 'set_instance_properties', args: {id: first.id,  properties: {filters: [{property: 'status', value: 'healthy'}]}}}},
            {forward: {tool: 'set_instance_properties', args: {id: second.id, properties: {filters: [{property: 'status', value: 'healthy'}]}}}}
        ];

        const result = await service.replayTransaction({archiveId: 'archive-throwing-published', ops}, ID);
        second.un('filter', listener);

        expect(result.replayed).toBe(false);
        expect(result.applied).toBe(2);             // the first op plus the throwing op that published
        expect(result.reason).toBe('replay-denied: publish boom');
        expect(ids(first)).toEqual([1, 3]);
        expect(ids(second)).toEqual([1, 3]);        // the second Store published before throwing
        expect(stack().committed).toHaveLength(0);
        expect(stack().open).toBeNull()
    });

    test('a listener throwing null surfaces a real error and releases the named-batch reservation', async () => {
        const store = createStore(false, threeRows());
        await store.ready();
        await service.beginTransaction({name: 'null-listener'}, ID);

        const listener = () => { throw null };
        store.on('filter', listener);

        let error = null;

        try {
            write(store, {filters: [{property: 'status', value: 'healthy'}]});
        } catch (caught) {
            error = caught
        } finally {
            store.un('filter', listener)
        }

        expect(error).toBeInstanceOf(Error);
        expect(error.message).toBe('null');         // the string form of the thrown value
        expect(error.applied).toBe(true);
        expect(ids(store)).toEqual([1, 3]);         // the projection really changed
        expect(stack().committed).toHaveLength(0);  // no history was committed for it

        // The reservation was released: a following write in the same named batch commits cleanly.
        expect(write(store, {sorters: [{property: 'id', direction: 'DESC'}]}).success).toBe(true);
        expect(await service.commitTransaction({}, ID)).toEqual({committed: true, txId: 'batch:null-listener', ops: 1})
    });

    test('a listener throwing a frozen Error keeps its message and applied status', async () => {
        const store = createStore(false, threeRows());
        await store.ready();
        await service.beginTransaction({name: 'frozen-listener'}, ID);

        const frozen   = Object.freeze(new Error('frozen boom'));
        const listener = () => { throw frozen };
        store.on('filter', listener);

        let error = null;

        try {
            write(store, {filters: [{property: 'status', value: 'healthy'}]});
        } catch (caught) {
            error = caught
        } finally {
            store.un('filter', listener)
        }

        expect(error).toBeInstanceOf(Error);
        expect(error.message).toBe('frozen boom');  // the original message survives the copy
        expect(error.applied).toBe(true);
        expect(ids(store)).toEqual([1, 3]);         // the projection really changed
        expect(stack().committed).toHaveLength(0);

        // The reservation was released: a following write in the same named batch commits cleanly
        // (it fails with a pending reservation when the failed write stranded one).
        expect(write(store, {sorters: [{property: 'id', direction: 'DESC'}]}).success).toBe(true);
        expect(await service.commitTransaction({}, ID)).toEqual({committed: true, txId: 'batch:frozen-listener', ops: 1})
    });

    test('a listener throwing a plain object surfaces its own message and applied status', async () => {
        const store = createStore(false, threeRows());
        await store.ready();
        await service.beginTransaction({name: 'object-listener'}, ID);

        const listener = () => { throw {message: 'object boom', applied: true} };
        store.on('filter', listener);

        let error = null;

        try {
            write(store, {filters: [{property: 'status', value: 'healthy'}]});
        } catch (caught) {
            error = caught
        } finally {
            store.un('filter', listener)
        }

        expect(error).toBeInstanceOf(Error);
        expect(error.message).toBe('object boom');  // never "[object Object]"
        expect(error.applied).toBe(true);
        expect(ids(store)).toEqual([1, 3]);         // the projection really changed
        expect(stack().committed).toHaveLength(0);

        // The reservation was released: a following write in the same named batch commits cleanly.
        expect(write(store, {sorters: [{property: 'id', direction: 'DESC'}]}).success).toBe(true);
        expect(await service.commitTransaction({}, ID)).toEqual({committed: true, txId: 'batch:object-listener', ops: 1})
    });

    test('a listener throwing a null-prototype object surfaces its message without a coercion error', async () => {
        const store = createStore(false, threeRows());
        await store.ready();
        await service.beginTransaction({name: 'null-proto-listener'}, ID);

        // A null-prototype object has no toString, so String() raises a coercion TypeError on it.
        const thrown   = Object.assign(Object.create(null), {message: 'null-proto boom', applied: true});
        const listener = () => { throw thrown };
        store.on('filter', listener);

        let error = null;

        try {
            write(store, {filters: [{property: 'status', value: 'healthy'}]});
        } catch (caught) {
            error = caught
        } finally {
            store.un('filter', listener)
        }

        expect(error).toBeInstanceOf(Error);
        expect(error.message).toBe('null-proto boom'); // the coercion TypeError must not replace it
        expect(error.applied).toBe(true);
        expect(ids(store)).toEqual([1, 3]);            // the projection really changed
        expect(stack().committed).toHaveLength(0);

        // The reservation was released: a following write in the same named batch commits cleanly.
        expect(write(store, {sorters: [{property: 'id', direction: 'DESC'}]}).success).toBe(true);
        expect(await service.commitTransaction({}, ID)).toEqual({committed: true, txId: 'batch:null-proto-listener', ops: 1})
    });

    test('a listener throwing an Error with a hostile applied setter fails on the original message', async () => {
        const store = createStore(false, threeRows());
        await store.ready();
        await service.beginTransaction({name: 'hostile-setter-listener'}, ID);

        // The setter accepts the current value (so probing the original's writability passes) but
        // rejects true: failure handling assigns applied=true after publication, which must land on
        // a fresh writable copy instead of invoking the hostile setter.
        const hostile = new Error('hostile boom');
        let stored;

        Object.defineProperty(hostile, 'applied', {
            get: () => stored,
            set(value) {
                if (value === true) throw 'raw-escape-string';
                stored = value
            }
        });

        const listener = () => { throw hostile };
        store.on('filter', listener);

        let error = null;

        try {
            write(store, {filters: [{property: 'status', value: 'healthy'}]});
        } catch (caught) {
            error = caught
        } finally {
            store.un('filter', listener)
        }

        expect(error).toBeInstanceOf(Error);         // no raw string escapes the assignment site
        expect(error.message).toBe('hostile boom');  // the original message survives
        expect(error.applied).toBe(true);
        expect(ids(store)).toEqual([1, 3]);          // the projection really changed
        expect(stack().committed).toHaveLength(0);

        // Failure handling ran: the guard recorded the retained hold with the normalized error.
        expect(client.writeGuard.leaseReceipts().some(receipt =>
            receipt.reason === 'error-retained' && receipt.error === 'hostile boom'
        )).toBe(true);

        // The reservation was released: a following write in the same named batch commits cleanly.
        expect(write(store, {sorters: [{property: 'id', direction: 'DESC'}]}).success).toBe(true);
        expect(await service.commitTransaction({}, ID)).toEqual({committed: true, txId: 'batch:hostile-setter-listener', ops: 1})
    });

    test('a setter creating a non-configurable property cannot escape the rollback containment', async () => {
        const store      = createStore(false, threeRows());
        const otherStore = createStore(false, threeRows());
        await store.ready();
        await otherStore.ready();
        await service.beginTransaction({name: 'non-configurable-setter'}, ID);

        // The hostile setter runs during the forward set, creates a non-configurable property named
        // after the other requested (previously unknown) key, and throws. Rolling back deletes that
        // key, which raises a secondary TypeError — contained, never replacing the original error,
        // never skipping the event-state restoration or failWritable. writable:false keeps the
        // property out of core.Base#destroy's delete loop, so the Store still destroys cleanly.
        Object.defineProperty(store, 'extra', {
            configurable: true,
            get         : () => 'preset',
            set(value) {
                Object.defineProperty(store, 'extra2', {
                    value, writable: false, enumerable: true, configurable: false
                });
                throw new Error('setter boom')
            }
        });

        let error = null;

        try {
            write(store, {filters: [{property: 'status', value: 'healthy'}], extra: 1, extra2: 2});
        } catch (caught) {
            error = caught
        }

        expect(error).toBeInstanceOf(Error);
        expect(error.message).toBe('setter boom'); // the delete TypeError must not replace it
        expect(store.suspendEvents).toBeFalsy();    // event state restored, not left suspended
        expect(ids(store)).toEqual([1, 2, 3]);      // the projection rolled back
        expect(stack().committed).toHaveLength(0);

        // Verified rollback refusal: extra2 was requested, the throwing setter created it non-configurable,
        // and the cleanup delete cannot remove it — a requested property stays changed, so the rollback
        // cannot be verified complete. The disposition is 'unknown' (never 'rollback-complete'), the
        // mutation is reported as live (applied: true) and the hold is RETAINED, not released.
        expect(error.applied).toBe(true);
        expect(store.extra2).toBe(1);               // the requested key the write added is still present
        expect(client.writeGuard.heldLocks()).toHaveLength(1);
        expect(client.writeGuard.leaseReceipts().some(receipt =>
            receipt.reason === 'error-retained' && receipt.mutationDisposition === 'unknown'
        )).toBe(true);

        // The retained hold denies a different writer until it expires or disconnects.
        expect(() => write(store, {autoSort: false}, OTHER)).toThrow(/Write denied/);

        // The reservation was still released: a following write in the same named batch commits cleanly.
        expect(write(otherStore, {sorters: [{property: 'id', direction: 'DESC'}]}).success).toBe(true);
        expect(await service.commitTransaction({}, ID)).toEqual({committed: true, txId: 'batch:non-configurable-setter', ops: 1})
    });

    test('a config listener throwing inside the rollback set is contained and runs once per set', async () => {
        const store = createStore(false, threeRows());
        await store.ready();
        await service.beginTransaction({name: 'rollback-listener'}, ID);

        // A config-change subscription fires during instance.set regardless of suspendEvents, so it
        // runs inside the forward set and again inside rollback's guarded set — once per set, an
        // inherent pairing of the write and its rollback. The rollback invocation must stay
        // contained by the guard: the original error remains the reported failure.
        const subscriber = Neo.create(core.Base);
        let   runs       = 0;

        const cleanup = subscriber.observeConfig(store, 'filters', () => {
            runs++;
            throw new Error(`subscriber boom ${runs}`)
        });

        let error = null;

        try {
            write(store, {filters: [{property: 'status', value: 'healthy'}]});
        } catch (caught) {
            error = caught
        } finally {
            cleanup();
            subscriber.destroy()
        }

        expect(error).toBeInstanceOf(Error);
        expect(error.message).toBe('subscriber boom 1'); // the rollback's secondary throw never replaces it
        expect(runs).toBe(2);                             // once per set: forward + rollback
        expect(store.suspendEvents).toBeFalsy();
        expect(ids(store)).toEqual([1, 2, 3]);           // the projection rolled back
        expect(stack().committed).toHaveLength(0);

        // The reservation was released: a following write in the same named batch commits cleanly.
        expect(write(store, {sorters: [{property: 'id', direction: 'DESC'}]}).success).toBe(true);
        expect(await service.commitTransaction({}, ID)).toEqual({committed: true, txId: 'batch:rollback-listener', ops: 1})
    });

    test('Undo accepts a preserved filter swapped to a same-membership different-field predicate', async () => {
        const store = createStore(false, [
            {id: 1, status: 'yes', rank: 5, tie: 7, value: 7, note: 'original'},
            {id: 2, status: 'no',  rank: 1, tie: 7, value: 7, note: 'original'},
            {id: 3, status: 'yes', rank: 3, tie: 7, value: 7, note: 'original'},
            {id: 4, status: 'no',  rank: 0, tie: 7, value: 7, note: 'original'}
        ], {model: {fields: [
            {name: 'id',     type: 'Integer'},
            {name: 'status', type: 'String'},
            {name: 'rank',   type: 'Integer'},
            {name: 'tie',    type: 'Integer'},
            {name: 'value',  type: 'Integer'},
            {name: 'note',   type: 'String'}
        ]}});
        await store.ready();

        // status === 'yes' and rank >= 2 select the same rows {1, 3}
        store.filters = [{property: 'status', value: 'yes'}];
        expect(ids(store)).toEqual([1, 3]);

        // A sort-only write captures its order evidence with the historical input names (status, id)
        expect(write(store, {sorters: [{property: 'id', direction: 'DESC'}]}).success).toBe(true);
        expect(ids(store)).toEqual([3, 1]);
        const mirror = mirrorIds(store);
        expect(mirror).toEqual([1, 2, 3, 4]);

        // The live filter is swapped outside the service to a different field with identical membership;
        // the visible and mirror order still match the captured evidence, so preflight passes.
        store.filters = [{property: 'rank', operator: '>=', value: 2}];
        expect(ids(store)).toEqual([3, 1]);
        expect(mirrorIds(store)).toEqual(mirror);

        const result = await service.undo({}, ID);

        expect(result.undone).toBe(true);
        expect(ids(store)).toEqual([1, 3]);
        expect(mirrorIds(store)).toEqual(mirror);
        expect(store.sorters).toHaveLength(0);
        expect(stack().committed).toHaveLength(0);
        expect(stack().redo).toHaveLength(1)
    })

    test('normalizePublicationError returns a fresh writable Error for hostile inputs', () => {
        // Guards the always-fresh-Error normalization design: hostile getters, coercion hooks, a frozen
        // error carrying applied:true and an own __proto__ key must never make normalization throw,
        // return the original, or produce an unwritable copy.
        const throwing = () => { throw new Error('secondary') };
        const getters  = Object.defineProperties({}, {
            message: {get: throwing}, applied: {get: throwing}, stack: {get: throwing}
        });
        const errGetter = Object.defineProperty(new Error(), 'message', {get: throwing});
        const frozen    = Object.freeze(Object.assign(new Error('frozen'), {applied: true}));
        const cases     = [
            [getters, '[object Object]'], [errGetter, 'unprintable publication error'],
            [{[Symbol.toPrimitive]: throwing}, 'unprintable publication error'],
            [{toString: throwing}, 'unprintable publication error'],
            [{message: 4}, '[object Object]'], [frozen, 'frozen', true],
            [{toString: () => 'custom'}, 'custom'],
            [JSON.parse('{"__proto__":{"applied":true},"message":"safe"}'), 'safe'],
            [null, 'null'], [undefined, 'undefined'], [Symbol('matrix'), 'Symbol(matrix)']
        ];
        for (const [original, message, applied] of cases) {
            const copy = service.normalizePublicationError(original);
            expect(copy).toBeInstanceOf(Error);
            expect(copy).not.toBe(original);
            expect(copy.message).toBe(message);
            expect(copy.applied).toBe(applied);
            copy.applied = true;
            expect(copy.applied).toBe(true)
        }
    });

    test('a projection capture exception during preflight releases the write hold', async () => {
        // Every fallible step after the write-hold acquisition sits inside the cleanup try: a throwing
        // captureProjectionOrder() override must propagate its own error and leave no stranded hold.
        const store = createStore(false, threeRows());
        await store.ready();

        store.captureProjectionOrder = () => { throw new Error('capture failure') };

        let error = null;

        try {
            write(store, {filters: [{property: 'status', value: 'healthy'}]});
        } catch (caught) {
            error = caught
        } finally {
            delete store.captureProjectionOrder
        }

        expect(error).toBeInstanceOf(Error);
        expect(error.message).toBe('capture failure');
        expect(ids(store)).toEqual([1, 2, 3]);          // the preflight failed before any mutation
        expect(stack().committed).toHaveLength(0);
        expect(client.writeGuard.heldLocks()).toHaveLength(0) // the hold was released, not stranded
    });

    test('a secondary mirror read during cleanup never replaces the primary failure or skips release', async () => {
        // The rollback finally's reads are adversarial surfaces too: a one-shot allItems getter installed
        // after the rollback must not replace the primary error, skip the reservation release or skip
        // failWritable.
        const store = createStore(false, threeRows());
        await store.ready();
        await service.beginTransaction({name: 'mirror-read'}, ID);

        const subscriber = Neo.create(core.Base);
        const cleanup    = subscriber.observeConfig(store, 'filters', () => { throw new Error('primary') });

        const rollback = service.rollbackProjectionWrite;
        service.rollbackProjectionWrite = function(args) {
            const result     = rollback.call(this, args);
            const descriptor = Object.getOwnPropertyDescriptor(store, 'allItems');
            Object.defineProperty(store, 'allItems', {configurable: true, get() {
                Object.defineProperty(store, 'allItems', descriptor);
                throw new Error('secondary mirror read')
            }});
            return result
        };

        let error = null;

        try {
            write(store, {filters: [{property: 'status', value: 'healthy'}]});
        } catch (caught) {
            error = caught
        } finally {
            service.rollbackProjectionWrite = rollback;
            cleanup();
            subscriber.destroy()
        }

        expect(error).toBeInstanceOf(Error);
        expect(error.message).toBe('primary');         // the secondary read never replaces it
        expect(ids(store)).toEqual([1, 2, 3]);
        expect(store.suspendEvents).toBeFalsy();

        // The reservation release and failWritable ran independently of the failed read.
        expect(write(store, {sorters: [{property: 'id', direction: 'DESC'}]}).success).toBe(true);
        expect(await service.commitTransaction({}, ID)).toEqual({committed: true, txId: 'batch:mirror-read', ops: 1})
    });

    test('an incomplete rollback after a taken-effect mutation retains the hold as unknown', async () => {
        // Mutation tracking is separate from rollback completion: when the forward filter took effect and
        // the rollback helper itself fails, the disposition must be 'unknown' (never 'pre-mutation'), so
        // the guard retains the hold because the mutation may still be live.
        const store = createStore(false, threeRows());
        await store.ready();

        const population = service.restoreProjectionPopulation;
        const rollback   = service.rollbackProjectionWrite;
        service.restoreProjectionPopulation = () => { throw new Error('primary') };
        service.rollbackProjectionWrite     = () => { throw new Error('rollback') };

        let error = null;

        try {
            write(store, {filters: [{property: 'status', value: 'healthy'}]});
        } catch (caught) {
            error = caught
        } finally {
            service.restoreProjectionPopulation = population;
            service.rollbackProjectionWrite     = rollback
        }

        expect(error).toBeInstanceOf(Error);
        expect(error.message).toBe('primary');
        expect(ids(store)).toEqual([1, 3]);          // the forward filter took effect; the rollback never ran
        expect(client.writeGuard.heldLocks()).toHaveLength(1); // retained, not released as pre-mutation
        expect(client.writeGuard.leaseReceipts().some(receipt =>
            receipt.reason === 'error-retained' && receipt.mutationDisposition === 'unknown'
        )).toBe(true)
    });

    test('a transient event-state restore failure is retried and verified', async () => {
        // Event-state restoration is verified by re-reading suspendEvents after the assignment, with one
        // retry: a setter that refuses the first resume must not leave the Store suspended. The resume
        // refusal is the primary failure; a config subscriber armed alongside it must never fire, because
        // a refused write discards its deferred notifications instead of publishing them.
        const store = createStore(false, threeRows());
        await store.ready();

        let suspended = false, refuse = true;
        Object.defineProperty(store, 'suspendEvents', {
            configurable: true, get: () => suspended,
            set(value) {
                if (!value && refuse) {
                    refuse = false;
                    throw new Error('secondary resume')
                }
                suspended = value
            }
        });

        const subscriber = Neo.create(core.Base);
        let   runs       = 0;
        const cleanup    = subscriber.observeConfig(store, 'filters', () => { runs++ });

        try {
            expect(() => write(store, {filters: [{property: 'status', value: 'healthy'}]})).toThrow('secondary resume');
            expect(store.suspendEvents).toBe(false);  // read while the probe setter is still installed
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(runs).toBe(0)                      // the refused write notified no reader
        } finally {
            delete store.suspendEvents;
            cleanup();
            subscriber.destroy()
        }
    });

    test('a reservation release failure stays recoverable and never strands the named batch', async () => {
        // When releaseReservation throws, the cleanup retries once and then keeps the handle in a
        // recoverable orphan list instead of discarding it, so the next batch interaction can release it.
        const store = createStore(false, threeRows());
        await store.ready();
        await service.beginTransaction({name: 'release-retry'}, ID);

        const release = transactionService.releaseReservation;
        transactionService.releaseReservation = () => { throw new Error('secondary release') };

        const listener = () => { throw new Error('primary') };
        store.on('filter', listener);

        try {
            expect(() => write(store, {filters: [{property: 'status', value: 'healthy'}]})).toThrow('primary')
        } finally {
            transactionService.releaseReservation = release;
            store.un('filter', listener)
        }

        // The stranded reservation was recovered by the next batch interaction: the batch commits cleanly.
        expect(write(store, {sorters: [{property: 'id', direction: 'DESC'}]}).success).toBe(true);
        expect(await service.commitTransaction({}, ID)).toEqual({committed: true, txId: 'batch:release-retry', ops: 1})
    });

    test('archive replay ignores an applied flag claimed by a prepublication subscriber', async () => {
        // The projection writer owns the applied status it reports: a prepublication subscriber throwing
        // {applied: true} must not inflate the archive replay count when the write rolled back fully.
        const store = createStore(false, threeRows());
        await store.ready();

        const subscriber = Neo.create(core.Base);
        const cleanup    = subscriber.observeConfig(store, 'filters', () => { throw {message: 'primary', applied: true} });

        try {
            const result = await service.replayTransaction({archiveId: 'applied-ownership', ops: [{
                forward: {tool: 'set_instance_properties', args: {id: store.id, properties: {filters: [{property: 'status', value: 'healthy'}]}}}
            }]}, ID);

            expect(ids(store)).toEqual([1, 2, 3]);    // the write rolled back fully
            expect(result).toMatchObject({replayed: false, applied: 0})
        } finally {
            cleanup();
            subscriber.destroy()
        }
    });

    test('a refused write discards its deferred notifications instead of firing them in the rollback set', async () => {
        // Config subscribers no longer run inside the forward or rollback sets: both run inside the
        // deferral window a projection transaction opens, and a refused write discards that window.
        // A subscriber that would throw therefore never fires at all, the primary error survives
        // untouched, and the projection is restored.
        const store = createStore(false, threeRows());
        await store.ready();

        const subscriber = Neo.create(core.Base);
        let   runs       = 0;
        const cleanup    = subscriber.observeConfig(store, 'filters', () => { if (++runs === 2) throw new Error('rollback') });

        const population = service.restoreProjectionPopulation;
        service.restoreProjectionPopulation = () => { throw new Error('primary') };

        try {
            expect(() => write(store, {filters: [{property: 'status', value: 'healthy'}]})).toThrow('primary');
            expect(runs).toBe(0);                             // no notification on a refused write
            expect(ids(store)).toEqual([1, 2, 3])
        } finally {
            service.restoreProjectionPopulation = population;
            cleanup();
            subscriber.destroy()
        }
    });

    test('a retired-rule destroy hook throw after projection changes stays contained', async () => {
        // The commit-time destroy of a replaced rule can throw after the projection changed; the failure
        // stays contained, keeps its own message and leaves the pre-write projection in place.
        const store = createStore(false, threeRows(), {filters: [{property: 'status', value: 'healthy'}]});
        await store.ready();

        const old        = store.filters[0];
        const subscriber = Neo.create(core.Base);
        const cleanup    = subscriber.observeConfig(old, 'isDestroying', () => { throw new Error('destroy primary') });

        try {
            expect(ids(store)).toEqual([1, 3]);
            expect(() => write(store, {filters: [{property: 'status', value: 'queued'}]})).toThrow('destroy primary');
            expect(ids(store)).toEqual([1, 3])
        } finally {
            cleanup();
            subscriber.destroy()
        }
    });

    test('a rollback set that throws before re-adopting still restores the projection transaction', async () => {
        // The rollback helper's inner set catch must not skip endProjectionTransaction. The forward set
        // completes fully (filters and sorters adopted, rows visibly re-derived), then an overridden
        // restoreProjectionPopulation fails the write. The rollback set runs in raw key order — sorters
        // first — and its chained hook throws there, before filters are re-adopted: only the projection
        // transaction restore returns the rows.
        const store = createStore(false, threeRows());
        await store.ready();
        await service.beginTransaction({name: 'rollback-set-throw'}, ID);

        let   sorterCalls              = 0;
        const originalBeforeSetSorters = store.beforeSetSorters; // resolved through the prototype chain
        store.beforeSetSorters = function(value, oldValue) {
            if (++sorterCalls === 2) throw new Error('rollback set boom'); // the rollback set, before filters
            return originalBeforeSetSorters.call(this, value, oldValue)
        };

        const population = service.restoreProjectionPopulation;
        service.restoreProjectionPopulation = () => { throw new Error('primary') };

        let error = null;

        try {
            write(store, {sorters: [{property: 'id', direction: 'DESC'}], filters: [{property: 'status', value: 'healthy'}]});
        } catch (caught) {
            error = caught
        } finally {
            delete store.beforeSetSorters;
            service.restoreProjectionPopulation = population
        }

        expect(error).toBeInstanceOf(Error);
        expect(error.message).toBe('primary');       // the rollback set's secondary throw never replaces it
        expect(sorterCalls).toBe(2);
        expect(ids(store)).toEqual([1, 2, 3]);      // endProjectionTransaction restored the projection
        expect(store.suspendEvents).toBeFalsy();
        expect(stack().committed).toHaveLength(0);

        // The reservation was released: a following write in the same named batch commits cleanly.
        expect(write(store, {sorters: [{property: 'id', direction: 'DESC'}]}).success).toBe(true);
        expect(await service.commitTransaction({}, ID)).toEqual({committed: true, txId: 'batch:rollback-set-throw', ops: 1})
    })

    // Regression coverage for the write-path ordering guarantees. Every test below pins current
    // behavior directly: the dispatch classification, the mutation boundary and the disposition
    // contract are asserted from the observable state, not from process history.

    test('r7 dispatch classification runs before the write-hold acquisition', async () => {
        // B1: isProjectionTarget read a throwing captureProjectionOrder getter AFTER assertWritable, so the
        // original error propagated with the hold still held. The classification now runs before the
        // acquisition: a throwing getter propagates with no lock held.
        const store = createStore(false, threeRows());
        await store.ready();
        Object.defineProperty(store, 'captureProjectionOrder', {configurable: true, get() { throw new Error('dispatch') }});

        try {
            expect(() => write(store, {filters: []})).toThrow('dispatch');
            expect(client.writeGuard.heldLocks()).toHaveLength(0)
        } finally {
            delete store.captureProjectionOrder
        }
    });

    test('r7 a nested preflight throw cannot double-end an outer same-writer acquisition', async () => {
        // B2: the projection writer finalizes its own hold on every path; the dispatch safety net must not
        // end the same acquisition again. With an outer same-writer acquisition active, a nested preflight
        // throw dropped the shared lease's inFlight from the expected 1 to 0.
        const store = createStore(false, threeRows());
        await store.ready();
        const outer = service.assertWritable(ID, store.id);
        store.captureProjectionOrder = () => { throw new Error('nested') };

        try {
            expect(() => write(store, {filters: []})).toThrow('nested');
            expect(client.writeGuard.heldLocks()[0].inFlight).toBe(1)
        } finally {
            delete store.captureProjectionOrder;
            service.finishWritable(outer)
        }
    });

    test('r7 endWrite no-ops on an already-ended acquisition receipt', async () => {
        // B2 receipt semantics: each acquisition is finalized at most once. Ending the same receipt twice
        // must not decrement the shared lease twice while another acquisition is still in flight.
        const store = createStore(false, threeRows());
        await store.ready();
        const outer  = service.assertWritable(ID, store.id),
              nested = service.assertWritable(ID, store.id);

        expect(client.writeGuard.heldLocks()[0].inFlight).toBe(2);

        client.writeGuard.endWrite(nested, {failed: true, mutationDisposition: 'unknown'});
        client.writeGuard.endWrite(nested, {failed: true, mutationDisposition: 'unknown'});

        expect(client.writeGuard.heldLocks()[0].inFlight).toBe(1);

        service.finishWritable(outer);

        expect(client.writeGuard.heldLocks()[0].inFlight).toBe(0)
    });

    test('r7 a failed scalar rollback retains applied state', async () => {
        // B3: rollback-complete requires read-back verification of every requested property. A mixed
        // filter+extra write whose rollback set refuses the scalar restore left extra at 1 while the
        // writer reported applied: false, classified rollback-complete and released the lock.
        const store = createStore(false, threeRows());
        await store.ready();
        store.extra = 0;

        const set     = store.set,
              restore = service.restoreProjectionPopulation;

        store.set = function(config) {
            if (config.extra === 0) throw new Error('rollback scalar refused');
            return set.call(this, config)
        };
        service.restoreProjectionPopulation = () => { throw new Error('primary') };

        try {
            let error;
            try {
                write(store, {filters: [{property: 'status', value: 'healthy'}], extra: 1})
            } catch (caught) {
                error = caught
            }

            expect(error?.message).toBe('primary');
            expect(ids(store)).toEqual([1, 2, 3]);   // the projection transaction restore returned the rows
            expect(store.extra).toBe(1);             // the scalar restore was refused: the mutation is live
            expect.soft(error.applied).toBe(true);
            expect.soft(client.writeGuard.heldLocks()).toHaveLength(1)
        } finally {
            delete store.set;
            service.restoreProjectionPopulation = restore
        }
    });

    test('r7 a start hook that mutates before returning its handle is reported honestly', async () => {
        // B4: the mutation boundary flips BEFORE the start hook runs. A hook that calls the real start,
        // suspends events and throws before returning the handle leaves the scope open and the Store
        // suspended — the writer never assigned event state itself and holds no transaction handle, so it
        // cannot roll back: it must report the mutation as live (applied: true) and retain the hold
        // instead of releasing it as pre-mutation. The caller recovers the visible state (finally below).
        const store = createStore(false, threeRows());
        await store.ready();
        const start = store.startProjectionTransaction;
        let state;

        store.startProjectionTransaction = function() {
            state = start.call(this);
            this.suspendEvents = true;
            throw new Error('start hook')
        };

        try {
            let error;
            try {
                write(store, {filters: [{property: 'status', value: 'healthy'}]})
            } catch (caught) {
                error = caught
            }

            expect(error?.message).toBe('start hook');
            expect.soft(store.suspendEvents).toBe(true);   // the hook's suspension stays visible
            expect.soft(error.applied).toBe(true);
            expect.soft(client.writeGuard.heldLocks()).toHaveLength(1)
        } finally {
            delete store.startProjectionTransaction;
            if (state) store.endProjectionTransaction(state, false);
            store.suspendEvents = false
        }
    });

    test('r7 success requires actual publication after resume', async () => {
        // B5a: the resume is verified by read-back BEFORE the rollback path is retired. A setter that
        // accepted the suspension but silently rejects the resume must route the write into the rollback
        // path — never success: true while the publication stays suppressed.
        //
        // With a caller-owned accessor that never accepts false, the Store stays
        // suspended from the writer's suspension onward, so no fire can reach the listener — zero visible
        // events is the only honest outcome (manufacturing one would require deleting the caller's own
        // property). The contract asserted here is the honest one: success false, applied true, hold
        // retained, rows restored, the rejected resume left visible for the caller.
        const store = createStore(false, threeRows());
        await store.ready();
        let suspended = false, events = 0;
        Object.defineProperty(store, 'suspendEvents', {
            configurable: true,
            get         : () => suspended,
            set(value) { if (value) suspended = true }
        });

        const listener = () => { events++ };
        store.on('filter', listener);

        try {
            const result = write(store, {filters: [{property: 'status', value: 'healthy'}]});
            expect.soft(result.success).toBe(false);
            expect.soft(result.applied).toBe(true);
            expect.soft(events).toBe(0);                 // see the deviation note above
            expect.soft(ids(store)).toEqual([1, 2, 3]);  // the rollback path restored the rows
            expect.soft(store.suspendEvents).toBe(true); // the rejected resume stays visible
            expect.soft(client.writeGuard.heldLocks()).toHaveLength(1)
        } finally {
            delete store.suspendEvents;
            store.un('filter', listener)
        }
    });

    test('r7 a publication listener can suspend subsequent events', async () => {
        // B5b: the cleanup's event-state restore is scoped to failure paths — once publication begins the
        // writer must not restore writer-owned event state over a listener's deliberate suspension.
        const store = createStore(false, threeRows());
        await store.ready();
        const listener = () => { store.suspendEvents = true };
        store.on('filter', listener);

        try {
            expect(write(store, {filters: [{property: 'status', value: 'healthy'}]}).success).toBe(true);
            expect(store.suspendEvents).toBe(true)
        } finally {
            store.un('filter', listener);
            store.suspendEvents = false
        }
    });

    test('r7 orphan recovery ties to reservation invalidation', async () => {
        // SF1: a persistently throwing release queues an orphan. Once an invalidation event (the write
        // abort) deactivates the reservation and frees its capacity slot, the sweep must drop the entry
        // WITHOUT another release call — recovery is tied to invalidation, not to retrying every handle
        // on every interaction.
        const store = createStore(false, threeRows());
        await store.ready();
        await service.beginTransaction({name: 'orphan-invalidation'}, ID);

        const release    = transactionService.releaseReservation,
              population = service.restoreProjectionPopulation;
        let calls = 0;
        transactionService.releaseReservation = () => { calls++; throw new Error('persistent release') };
        service.restoreProjectionPopulation   = () => { throw new Error('primary') };

        try {
            try {
                write(store, {filters: [{property: 'status', value: 'healthy'}]})
            } catch {}

            expect(calls).toBe(2);       // the failed write's own cleanup retried the release twice

            // The abort invalidates the orphaned reservation (active=false, capacity slot removed).
            expect(await service.abortTransaction({}, ID)).toMatchObject({aborted: true});

            // Two sweep-triggering interactions (preflight refusals sweep first): the invalidated entry
            // is dropped without a release call, so the counter never moves again.
            try { write(store, {filters: [{filterBy: () => true}]}) } catch {}
            try { write(store, {filters: [{filterBy: () => true}]}) } catch {}

            expect(calls).toBe(2)
        } finally {
            transactionService.releaseReservation = release;
            service.restoreProjectionPopulation   = population
        }
    });

    test('r7 the orphan list is bounded across failed writes', async () => {
        // SF1: a persistent release failure must not grow the orphan list without bound across batches.
        // With orphanLimit 2, three failed writes leave at most two handles, so a final sweep retries at
        // most two releases — not the entire history.
        const store = createStore(false, threeRows());
        await store.ready();
        service.orphanLimit = 2;
        await service.beginTransaction({name: 'orphan-bound'}, ID);

        const release    = transactionService.releaseReservation,
              population = service.restoreProjectionPopulation;
        let calls = 0;
        transactionService.releaseReservation = () => { calls++; throw new Error('persistent release') };
        service.restoreProjectionPopulation   = () => { throw new Error('primary') };

        try {
            for (let i = 0; i < 3; i++) {
                try {
                    write(store, {filters: [{property: 'status', value: 'healthy'}]})
                } catch {}
            }

            const before = calls;
            try { write(store, {filters: [{filterBy: () => true}]}) } catch {}   // sweeps, then refuses preflight

            expect(calls - before).toBe(2)
        } finally {
            transactionService.releaseReservation = release;
            service.restoreProjectionPopulation   = population
        }
    });

    test('r7 a transient isDestroyed read does not skip the requested-key cleanup', async () => {
        // SF2: the cleanup read instance.isDestroyed inside a single try — a transient throw skipped the
        // delete of a requested key the write added. The read retries once (readGuarded discipline), so
        // the delete still runs and the key is removed.
        const store = createStore(false, threeRows());
        await store.ready();

        const rollback   = service.rollbackProjectionWrite,
              population = service.restoreProjectionPopulation;
        let armed = false, threw = false;

        Object.defineProperty(store, 'isDestroyed', {
            configurable: true,
            get() {
                if (armed && !threw) {
                    threw = true;
                    throw new Error('transient isDestroyed')
                }
                return false
            }
        });
        service.restoreProjectionPopulation = () => { throw new Error('primary') };
        service.rollbackProjectionWrite = function(args) {
            const result = rollback.call(this, args);
            armed = true;   // arm after the rollback set + transaction restore: the next read is the cleanup's
            return result
        };

        try {
            let error;
            try {
                write(store, {filters: [{property: 'status', value: 'healthy'}], extra: 1})
            } catch (caught) {
                error = caught
            }

            expect(error?.message).toBe('primary');
            expect(threw).toBe(true);               // the transient throw really landed on the cleanup read
            expect('extra' in store).toBe(false)    // the requested key the write added is removed
        } finally {
            delete store.isDestroyed;
            service.rollbackProjectionWrite = rollback;
            service.restoreProjectionPopulation = population
        }
    })

    test('r8 an existing undefined-valued key refuses before mutation (preflight fail-closed)', async () => {
        // A declared undefined property cannot survive the JSON capture buildSetReverse performs for the
        // inverse, so the capture invalidates and the write is refused BEFORE any mutation
        // (inverse-unavailable) — the rollback setter never runs. The honest contract is the fail-closed
        // refusal asserted here. The rollback read-back additionally verifies presence for existing keys
        // (key in instance && value equality against the independent snapshot), which the aliasing probe
        // below exercises.
        const store = createStore(false, threeRows());
        await store.ready();
        store.extra = undefined;
        let events = 0;
        store.on('filter', () => { events++ });

        const outcome = write(store, {filters: [{property: 'status', value: 'healthy'}], extra: 1});

        expect(outcome.success).toBe(false);
        expect(outcome.reason).toContain('inverse-unavailable');
        expect(ids(store)).toEqual([1, 2, 3]);          // nothing mutated
        expect('extra' in store).toBe(true);            // the pre-write key is untouched
        expect(store.extra).toBe(undefined);
        expect(events).toBe(0);                          // nothing published
        expect(client.writeGuard.heldLocks()).toHaveLength(0) // a pre-mutation refusal releases a created hold
    });

    test('r8 mixed record removal and in-place property edit must retain live mutation', async () => {
        // B1: the pre-write capture must be INDEPENDENT of the live object. A setter that mutates the
        // requested object in place and removes a row, then throws during the rollback, leaves a live
        // mutation the aliased capture cannot see: the read-back must compare against the snapshot,
        // fail, and retain the hold with an honest applied status.
        const store = createStore(false, threeRows());
        await store.ready();
        store.extra = {value: 0};
        const set     = store.set, population = service.restoreProjectionPopulation;
        let   removed = false;
        store.set = function(config) {
            if (config.extra?.value === 1 && !removed) {
                removed = true;
                this.remove(2);
                this.extra.value = 1;
                return set.call(this, {filters: config.filters})
            }
            if (removed) throw Error('rollback setter refused');
            return set.call(this, config)
        };
        service.restoreProjectionPopulation = () => { throw Error('primary') };
        try {
            let caught;
            try { write(store, {filters: [{property: 'status', value: 'healthy'}], extra: {value: 1}}) } catch (e) { caught = e }
            expect(removed).toBe(true);
            expect(caught?.message).toBe('primary');
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(store.extra.value).toBe(1);
            expect.soft(caught?.applied).toBe(true);
            expect.soft(client.writeGuard.heldLocks()).toHaveLength(1)
        } finally {
            delete store.set;
            service.restoreProjectionPopulation = population
        }
    });

    test('r8 retired filter hook can suspend after resume verification', async () => {
        // B2(i): a retired rule's destroy hook runs inside the commit, AFTER the resume read-back.
        // The event state must be re-verified after the commit hook chain: a hook that suspends events
        // post-resume must not yield a silent success:true with zero published events.
        const store = createStore(false, threeRows());
        await store.ready();
        store.set({filters: [{property: 'status', value: 'healthy'}]});
        const oldFilter = store.filters[0];
        const destroy   = oldFilter.destroy;
        oldFilter.destroy = function() {
            store.suspendEvents = true;
            return destroy.call(this)
        };
        let events = 0;
        store.on('filter', () => { events++ });
        const outcome = write(store, {filters: []});
        expect(store.suspendEvents).toBe(true);   // the hook's suspension stays visible
        expect(events).toBe(0);
        expect(outcome.success).toBe(false)
    });

    test('r8 failed commit hook after resume emits rollback filter event', async () => {
        // B2(ii): the resume already ran when the commit hook throws, so the rollback set runs with
        // live events unless the writer silences it. The rollback must stay silent through a commit
        // failure: zero rollback-emitted filter events.
        const store = createStore(false, threeRows());
        await store.ready();
        let events = 0;
        store.on('filter', () => { events++ });
        const end = store.endProjectionTransaction;
        store.endProjectionTransaction = function(state, commit) {
            if (commit) throw Error('commit hook refused');
            return end.call(this, state, commit)
        };
        try {
            expect(() => write(store, {filters: [{property: 'status', value: 'healthy'}]})).toThrow('commit hook refused');
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(events).toBe(0)
        } finally { delete store.endProjectionTransaction }
    });

    test('r8 receipt must be fenced across guard instances', async () => {
        // B3: token and operation-id sequences are per-guard-instance, so two guards mint colliding
        // receipts for the same writer and Store. The receipt must identify its issuing guard and
        // endWrite must refuse a foreign receipt as a no-op (idempotence stays intact within one guard).
        const store = createStore(false, threeRows());
        await store.ready();
        const first  = client.writeGuard;
        const second = Neo.create(WriteGuard);
        const a      = service.assertWritable(ID, store.id);
        try {
            client.writeGuard = second;
            const b = service.assertWritable(ID, store.id);
            expect.soft(second.endWrite(structuredClone(a)).ended).toBe(false);
            expect.soft(second.heldLocks()[0].inFlight).toBe(1);
            expect.soft(second.endWrite({...b}).ended).toBe(true);
            expect.soft(second.endWrite(structuredClone(b)).ended).toBe(false);
            expect(first.endWrite(a).ended).toBe(true)
        } finally {
            client.writeGuard = first;
            second.destroy()
        }
    });

    test('r8 copied receipts finalize once and stale token cannot affect handoff', async () => {
        // B3 guard: within ONE guard, spread and structured-clone copies still finalize exactly once,
        // and a stale receipt cannot touch the successor generation after a lease handoff.
        const store = createStore(false, threeRows());
        await store.ready();
        const guard = client.writeGuard;
        const first = service.assertWritable(ID, store.id);
        expect(guard.endWrite({...first}, {failed: true, mutationDisposition: 'pre-mutation'}).released).toBe(true);
        const successor = service.assertWritable(OTHER, store.id);
        expect(guard.endWrite(structuredClone(first)).ended).toBe(false);
        expect(guard.heldLocks()[0].inFlight).toBe(1);
        expect(guard.endWrite(structuredClone(successor)).ended).toBe(true);
        expect(guard.endWrite({...successor}).ended).toBe(false)
    });

    test('r8 a start hook that throws before returning its handle leaves no open scope', async () => {
        // B4: the hook opens the scope (the real start ran) and throws before returning the handle, so
        // the writer never received it. The writer must recover the opened scope itself — the handle
        // the hook captured is no longer on the collection's transaction stack afterwards — instead of
        // leaving recovery to a caller that holds no handle. Hook-owned state stays visible; the writer
        // never assigned event state before the start returned, so nothing of the writer's leaks.
        const store = createStore(false, threeRows());
        await store.ready();
        const start = store.startProjectionTransaction;
        let state;

        store.startProjectionTransaction = function() {
            state = start.call(this);
            throw new Error('start hook')
        };

        try {
            let error;
            try {
                write(store, {filters: [{property: 'status', value: 'healthy'}]})
            } catch (caught) {
                error = caught
            }

            expect(error?.message).toBe('start hook');
            expect(error?.applied).toBe(true);
            expect(store.suspendEvents).toBeFalsy();   // pre-call event state: neither side touched it
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            // The writer recovered the opened scope: the captured handle is no longer on the stack.
            expect(store.endProjectionTransaction(state, false)).toBe(false)
        } finally {
            delete store.startProjectionTransaction;
            if (state) store.endProjectionTransaction(state, false);
            store.suspendEvents = false
        }
    });

    test('r9 a clone failure refuses the write before mutation (r10 B1 ruling)', async () => {
        // When the capture cannot produce independent rollback evidence for a requested key, the write is
        // refused before any mutation — no scope starts, no setter runs, state is unchanged, no
        // reservation is admitted. A key whose pre-write value cannot be cloned leaves no faithful
        // restore evidence, so the refusal is the only honest outcome. The clone read ran user code that
        // threw, so the capture may already have mutated live state: the refusal carries applied: true
        // with the 'unknown' disposition and the hold retained, never a clean pre-mutation release.
        const store = createStore(false, threeRows());
        await store.ready();
        store.extra = {nested: [{value: 0}]};
        Object.defineProperty(store.extra, 'private', {get() { throw Error('cannot clone') }});
        const set     = store.set, start = store.startProjectionTransaction, reserve = transactionService.reserve;
        let   started = false, setCalls = 0, reservations = 0;
        store.set = function(config) {
            setCalls++;
            return set.call(this, config)
        };
        store.startProjectionTransaction = function() {
            started = true;
            return start.call(this)
        };
        transactionService.reserve = function(...args) {
            reservations++;
            return reserve.apply(this, args)
        };
        try {
            let outcome = write(store, {filters: [{property: 'status', value: 'healthy'}], extra: {}});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);           // the throwing capture read may have mutated state
            expect(started).toBe(false);                  // no scope starts
            expect(setCalls).toBe(0);                     // no setter runs
            expect(reservations).toBe(0);                 // no transaction is admitted
            expect(ids(store)).toEqual([1, 2, 3]);        // state unchanged
            expect(store.extra.nested[0].value).toBe(0);
            // The original getter never drops.
            expect(Object.getOwnPropertyDescriptor(store.extra, 'private')?.get).toBeInstanceOf(Function);
            // The disposition is 'unknown', never a clean pre-mutation claim: the hold is retained.
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            delete store.set;
            delete store.startProjectionTransaction;
            delete transactionService.reserve
        }
    });

    test('r9 the rollback setter input is independent of the verification snapshot', async () => {
        // B2: the rollback setter received a shallow spread of the verification snapshot, so a hostile
        // setter could mutate its input — the same nested object the read-back compares against — adopt
        // it and throw, rewriting its own evidence and passing the verification falsely. The setter now
        // receives a per-key deep clone: mutating the input cannot touch the snapshot, so the read-back
        // honestly fails and the disposition stays applied with the hold retained.
        const store = createStore(false, threeRows());
        await store.ready();
        store.extra = {nested: [{value: 0}]};
        const set   = store.set, population = service.restoreProjectionPopulation;
        let   calls = 0;
        store.set = function(config) {
            calls++;
            if (calls === 1) {
                this.remove(2);
                return set.call(this, config)
            }
            config.extra.nested[0].value = 9;   // mutate the setter INPUT, not the evidence
            set.call(this, config);             // adopt it
            throw Error('rollback setter normalized value')
        };
        service.restoreProjectionPopulation = () => { throw Error('forward failure') };
        try {
            let caught;
            try { write(store, {filters: [{property: 'status', value: 'healthy'}], extra: {nested: [{value: 1}]}}) } catch (e) { caught = e }
            expect(calls).toBe(2);
            expect(caught?.message).toBe('forward failure');
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(store.extra.nested[0].value).toBe(9);     // the adopted input mutation stayed live
            expect(caught?.applied).toBe(true);              // honestly reported, hold retained
            expect(client.writeGuard.heldLocks()).toHaveLength(1)
        } finally {
            delete store.set;
            service.restoreProjectionPopulation = population
        }
    });

    test('r9 a rejected rollback suspension skips the emitting setter and stays honest', async () => {
        // B3: the rollback path assigned suspendEvents = true without reading it back. A commit hook that
        // made the Store reject the next truthy suspension and then threw left the rollback setter running
        // with live events — one filter event leaked. The suspension is now verified by read-back before
        // any event-capable setter: a rejected suspension skips the setter and folds into the event-state
        // verification, so the disposition stays unknown with the hold retained.
        const store = createStore(false, threeRows());
        await store.ready();
        let events = 0, reject = false, suspended = store.suspendEvents;
        Object.defineProperty(store, 'suspendEvents', {configurable: true, get: () => suspended,
            set(value) { if (!(value && reject)) suspended = value }});
        store.on('filter', () => { events++ });
        const end = store.endProjectionTransaction;
        store.endProjectionTransaction = function(state, commit) {
            if (commit) { reject = true; throw Error('commit refused') }
            return end.call(this, state, commit)
        };
        try {
            let caught;
            try { write(store, {filters: [{property: 'status', value: 'healthy'}]}) } catch (e) { caught = e }
            expect(caught?.message).toBe('commit refused');
            expect(events).toBe(0);                   // no rollback event leaked
            expect(ids(store)).toEqual([1, 2, 3]);     // the projection restore still ran
            expect(caught?.applied).toBe(true);         // silencing failure: honest disposition
            expect(client.writeGuard.heldLocks()).toHaveLength(1)
        } finally {
            delete store.endProjectionTransaction;
            delete store.suspendEvents
        }
    });

    test('r9 scope recovery continues past an inner cleanup throw', async () => {
        // B4: the start-hook recovery loop broke on the first scope whose end threw — even when the scope
        // had already left the stack — stranding every outer scope the hook opened. Recovery is now
        // per-scope error-tolerant: each opened scope is ended inside its own containment, newest first,
        // so an inner cleanup error cannot stop the outer scopes from being recovered. The primary error
        // is preserved and the disposition stays unknown with the hold retained.
        const store = createStore(false, threeRows());
        await store.ready();
        const start = store.startProjectionTransaction, end = store.endProjectionTransaction, handles = [];
        store.startProjectionTransaction = function() {
            handles.push(start.call(this), start.call(this));
            throw Error('start failed')
        };
        store.endProjectionTransaction = function(state, commit) {
            const ended = end.call(this, state, commit);
            if (state === handles[1]) throw Error('inner cleanup failed');
            return ended
        };
        try {
            let caught;
            try { write(store, {filters: []}) } catch (e) { caught = e }
            expect(caught?.message).toBe('start failed');   // the primary error is preserved
            expect(caught?.applied).toBe(true);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            // Both scopes the hook opened were recovered: neither handle can end anything anymore.
            expect(end.call(store, handles[0], false)).toBe(false);
            expect(end.call(store, handles[1], false)).toBe(false);
            expect(store.projectionTransactionStack).toHaveLength(0)
        } finally {
            delete store.startProjectionTransaction;
            delete store.endProjectionTransaction;
            handles.forEach(handle => end.call(store, handle, false))
        }
    });

    test('r9 the projection transaction stack accessor is read-only', async () => {
        // B4: the accessor returned the live stack array, so a caller could pop() a scope off it — after
        // which the original end operation returned false and the scope leaked. The accessor now hands out
        // a defensive copy: mutating the returned array cannot touch the collection's stack.
        const store = createStore(false, threeRows());
        await store.ready();
        const scope = store.startProjectionTransaction();
        try {
            const exposed = store.projectionTransactionStack;
            expect(exposed).toHaveLength(1);
            try { exposed.pop() } catch {}
            expect(store.projectionTransactionStack).toHaveLength(1);   // the live stack is untouched
            expect(store.endProjectionTransaction(scope, false)).toBe(true)
        } finally {
            store.endProjectionTransaction(scope, false)
        }
    })

    test('r10 an unverifiable requested property is refused before publication (B1 ruling)', async () => {
        // A requested property whose pre-write value carries a nonenumerable throwing getter passes the
        // JSON preflight (JSON cannot see the getter), so the capture must refuse instead: the write never
        // publishes, no scope starts, no transaction is admitted, and the getter never drops. Without the
        // refusal, undo would report undone: true while the rollback had dropped the property's original
        // getter — a silent data loss. The clone read ran user code that threw, so the capture may already
        // have mutated live state: the refusal carries applied: true with the 'unknown' disposition and
        // the hold retained, never a clean pre-mutation release.
        const store = createStore(false, threeRows());
        await store.ready();
        store.extra = Object.defineProperty({nested: {value: 0}}, 'hidden', {
            get() { throw Error('hidden getter') }
        });
        const start  = store.startProjectionTransaction;
        let   starts = 0;
        store.startProjectionTransaction = function() {
            starts++;
            return start.call(this)
        };
        try {
            let outcome = write(store, {filters: [{property: 'status', value: 'healthy'}], extra: {nested: {value: 1}}});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);           // the throwing capture read may have mutated state
            expect(starts).toBe(0);                   // no scope starts, nothing publishes
            expect(stack().committed).toHaveLength(0); // no transaction is admitted
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(store.extra.nested.value).toBe(0);
            // The original getter never drops.
            expect(Object.getOwnPropertyDescriptor(store.extra, 'hidden')?.get).toBeInstanceOf(Function);
            // The disposition is 'unknown', never a clean pre-mutation claim: the hold is retained.
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            delete store.startProjectionTransaction
        }
    });

    test('r10 a Symbol-keyed requested value is refused before mutation (B2)', async () => {
        // The pre-write value carries an own Symbol key. Neo.clone copies it through Reflect.ownKeys, but
        // the read-back comparator walks Object.keys and the admitted JSON inverse cannot carry a Symbol —
        // no faithful evidence exists, so the write is refused before mutation. Without the refusal the
        // rollback would lose the Symbol-keyed value while reporting applied: false and releasing the
        // hold — a false certification.
        const store = createStore(false, threeRows());
        await store.ready();
        const key = Symbol('hidden');
        store.extra = Object.defineProperty({nested: {value: 0}}, key, {value: {n: 17}, enumerable: false});
        const start  = store.startProjectionTransaction;
        let   starts = 0;
        store.startProjectionTransaction = function() {
            starts++;
            return start.call(this)
        };
        try {
            let outcome = write(store, {filters: [{property: 'status', value: 'healthy'}], extra: {nested: {value: 1}}});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(starts).toBe(0);
            expect(ids(store)).toEqual([1, 2, 3]);
            // The Symbol-keyed value is untouched — never silently lost.
            expect(store.extra[key]).toEqual({n: 17});
            expect(client.writeGuard.heldLocks()).toHaveLength(0)
        } finally {
            delete store.startProjectionTransaction
        }
    });

    test('a nonenumerable string-keyed value refuses the write before mutation on every path', async () => {
        // The pre-write value carries a nonenumerable string key. The independent clone re-enumerates the
        // key, but the admitted JSON inverse cannot carry it — no faithful inverse exists, so the write is
        // refused before mutation on every path: no reservation is admitted, no scope starts, no setter
        // runs, and the value keeps its identity and its descriptor. An armed setter that would drop the
        // key and throw proves the mutation chain is never entered.
        const store = createStore(false, threeRows());
        await store.ready();
        store.extra = Object.defineProperty({nested: {value: 0}}, 'hidden', {value: {n: 17}, enumerable: false});
        const original = store.extra, set = store.set, start = store.startProjectionTransaction;
        let   calls    = 0, starts = 0;
        store.set = function(config) {
            if (++calls === 1) {
                this.remove(2)
            } else {
                set.call(this, {...config, extra: {nested: {value: 0}}});
                throw Error('lost hidden value')
            }
            return set.call(this, config)
        };
        store.startProjectionTransaction = function() {
            starts++;
            return start.call(this)
        };
        try {
            const outcome = write(store, {filters: [{property: 'status', value: 'healthy'}], extra: {nested: {value: 1}}});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(calls).toBe(0);                   // the setter never runs
            expect(starts).toBe(0);                  // no scope starts
            expect(store.extra).toBe(original);      // identity untouched
            expect(store.extra.hidden).toEqual({n: 17});
            // The original nonenumerable descriptor never flips.
            expect(Object.prototype.propertyIsEnumerable.call(store.extra, 'hidden')).toBe(false);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect(client.writeGuard.heldLocks()).toHaveLength(0)
        } finally {
            delete store.set;
            delete store.startProjectionTransaction
        }
    });

    for (const mode of ['reject mirror', 'throw then restore', 'invalidate store']) {
        test('r10 rollback event suspension across the store and mirror: ' + mode, async () => {
            // The Store suspension is verified before the mirror suspension setter runs, and in
            // 'invalidate store' that setter clears the Store's suspension AFTER the verification —
            // without a final boundary the rollback setter would emit one filter event and the failure
            // would report applied: false with zero holds. The complete target state is re-verified
            // immediately before the event-capable setter runs, and only plain data properties certify:
            // a post-verification clear or an accessor on either side skips the setter, so no event
            // leaks and the disposition stays honest (applied: true, hold retained).
            const store = createStore(false, threeRows(), {filters: [{property: 'status', value: 'healthy'}]});
            await store.ready();
            const mirror = store.allItems;
            expect(mirror).toBeTruthy();
            let armed = false, suspended = mirror.suspendEvents, calls = 0, events = 0;
            Object.defineProperty(mirror, 'suspendEvents', {configurable: true, get: () => suspended,
                set(value) {
                    if (value && armed && mode === 'reject mirror') return;
                    suspended = value;
                    if (value && armed && mode === 'throw then restore') throw Error('mirror suspension threw after assignment');
                    if (value && armed && mode === 'invalidate store') store.suspendEvents = false
                }});
            const set = store.set, end = store.endProjectionTransaction;
            store.set = function(config) {
                calls++;
                return set.call(this, config)
            };
            store.on('filter', () => { events++ });
            store.endProjectionTransaction = function(state, commit) {
                if (commit) {
                    armed = true;
                    throw Error('commit refused')
                }
                return end.call(this, state, commit)
            };
            try {
                let caught;
                try { write(store, {filters: [{property: 'status', value: 'queued'}]}) } catch (e) { caught = e }
                expect(caught?.message).toBe('commit refused');
                expect(caught?.applied).toBe(true);
                expect(calls).toBe(1);                    // the emitting setter never ran
                expect(events).toBe(0);                   // no filter event leaked
                expect(client.writeGuard.heldLocks()).toHaveLength(1)
            } finally {
                delete store.set;
                delete store.endProjectionTransaction;
                delete mirror.suspendEvents
            }
        })
    }

    test('r10 a scope opened during cleanup drains inside its outer scope (B4)', async () => {
        // Recovery re-reads the live stack before every selection, newest unattempted first, so a scope
        // the inner cleanup opened unwinds INSIDE its outer scope — ending the minted scope after its
        // outer scope would let the minted restore overwrite the outer restore and leave row 3 missing.
        // The minted scope unwinds first and the outer restore completes with the row set intact.
        const store = createStore(false, threeRows());
        await store.ready();
        const start = store.startProjectionTransaction, end = store.endProjectionTransaction, visited = [];
        let outer, middle, inner, minted;
        store.startProjectionTransaction = function() {
            outer = start.call(this);
            this.remove(3);
            middle = start.call(this);
            inner = start.call(this);
            throw Error('start refused')
        };
        store.endProjectionTransaction = function(scope, commit) {
            visited.push(scope);
            const out = end.call(this, scope, commit);
            if (scope === inner) minted = start.call(this);
            return out
        };
        try {
            let caught;
            try { write(store, {filters: []}) } catch (e) { caught = e }
            expect(caught?.message).toBe('start refused');
            expect(store.projectionTransactionStack).toHaveLength(0);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(visited).toEqual([inner, minted, middle, outer])
        } finally {
            delete store.startProjectionTransaction;
            delete store.endProjectionTransaction;
            store.projectionTransactionStack.forEach(scope => end.call(store, scope, false))
        }
    });

    test('r10 recovery accounts for every scope the start hook opened (cap)', async () => {
        // The scopes a start hook opened draw on their own finite allowance — each is visited when
        // reached, one attempt each — so every opened scope is accounted for: 101 opened scopes all close
        // and the stack drains completely.
        const store = createStore(false, threeRows());
        await store.ready();
        const start  = store.startProjectionTransaction, end = store.endProjectionTransaction;
        let   closes = 0;
        store.startProjectionTransaction = function() {
            for (let i = 0; i < 101; i++) start.call(this);
            throw Error('start refused')
        };
        store.endProjectionTransaction = function(...args) {
            closes++;
            return end.apply(this, args)
        };
        try {
            let caught;
            try { write(store, {filters: []}) } catch (e) { caught = e }
            expect(caught?.message).toBe('start refused');
            expect(caught?.applied).toBe(true);
            expect(closes).toBe(101);
            expect(store.projectionTransactionStack).toHaveLength(0)
        } finally {
            delete store.startProjectionTransaction;
            delete store.endProjectionTransaction;
            store.projectionTransactionStack.forEach(scope => end.call(store, scope, false))
        }
    });

    test('r10 scope minting during cleanup still stops at the runaway bound (cap)', async () => {
        // A cleanup that mints a new scope on every end must still stop at the bound — the runaway
        // detection keeps working and the outcome stays honestly unknown with the hold retained.
        // Guards the dynamic bound against removing the safety stop altogether.
        const store = createStore(false, threeRows());
        await store.ready();
        const start  = store.startProjectionTransaction, end = store.endProjectionTransaction;
        let   closes = 0;
        store.startProjectionTransaction = function() {
            start.call(this);
            throw Error('start refused')
        };
        store.endProjectionTransaction = function(...args) {
            closes++;
            const out = end.apply(this, args);
            start.call(this);
            return out
        };
        try {
            let caught;
            try { write(store, {filters: []}) } catch (e) { caught = e }
            expect(caught?.message).toBe('start refused');
            expect(caught?.applied).toBe(true);
            expect(closes).toBe(100);
            expect(store.projectionTransactionStack).toHaveLength(1)
        } finally {
            delete store.startProjectionTransaction;
            delete store.endProjectionTransaction;
            store.projectionTransactionStack.forEach(scope => end.call(store, scope, false))
        }
    })

    test('a nonenumerable string key refuses the write before mutation instead of at publication', async () => {
        // The pre-write payload carries a nonenumerable string key. The independent clone captures it
        // (re-enumerated), but the admitted JSON inverse cannot carry it — publishing would let undo
        // restore the JSON-shaped inverse and silently drop the key while reporting undone: true. The
        // write therefore refuses BEFORE mutation: no reservation is admitted, no scope starts, no setter
        // runs, and the payload keeps its identity and its nonenumerable descriptor.
        const store = createStore(false, threeRows());
        await store.ready();
        const original = Object.defineProperty({visible: 7}, 'hidden', {value: 42});
        store.payload = original;
        const start  = store.startProjectionTransaction, set = store.set;
        let   starts = 0, calls = 0;
        store.startProjectionTransaction = function() {
            starts++;
            return start.call(this)
        };
        store.set = function(...args) {
            calls++;
            return set.apply(this, args)
        };
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: {visible: 9}});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(starts).toBe(0);                   // refused before any scope starts
            expect(calls).toBe(0);                     // no setter runs
            expect(store.payload).toBe(original);      // untouched, same identity
            expect(store.payload.hidden).toBe(42);
            expect(Object.prototype.propertyIsEnumerable.call(store.payload, 'hidden')).toBe(false);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);   // nothing published, nothing to undo
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(0)
        } finally {
            delete store.startProjectionTransaction;
            delete store.set
        }
    });

    test('an array expando refuses the write before mutation on the immediate-failure path', async () => {
        // The pre-write payload is an array with an own non-index string key. The clone copies array
        // indices only, so no faithful rollback evidence exists for the expando on any path — the write
        // is refused before mutation: no scope starts, the payload keeps its identity and its expando.
        const store = createStore(false, threeRows());
        await store.ready();
        const original = Object.defineProperty([5], 'hidden', {value: 42});
        store.payload = original;
        const start  = store.startProjectionTransaction, end = store.endProjectionTransaction;
        let   starts = 0;
        store.startProjectionTransaction = function() {
            starts++;
            return start.call(this)
        };
        store.endProjectionTransaction = function(scope, commit) {
            if (commit) throw Error('publication abort');
            return end.call(this, scope, commit)
        };
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: [8]});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(starts).toBe(0);                       // refused before any scope starts
            expect(store.payload).toBe(original);         // untouched, same identity
            expect(store.payload.hidden).toBe(42);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect(client.writeGuard.heldLocks()).toHaveLength(0)
        } finally {
            delete store.startProjectionTransaction;
            delete store.endProjectionTransaction
        }
    });

    test('an array expando refuses the write before mutation on the publish path', async () => {
        // The same array-expando shape on a write that would publish: the admitted inverse is JSON-shaped
        // and cannot carry an array expando, so the write is refused before mutation and undo has
        // nothing to revert — the expando is never silently dropped.
        const store = createStore(false, threeRows());
        await store.ready();
        const original = Object.defineProperty([7], 'hidden', {value: 42});
        store.payload = original;
        const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: {visible: 9}});
        expect(outcome.success).toBe(false);
        expect(outcome.reason).toMatch(/^inverse-unavailable/);
        expect(store.payload).toBe(original);
        expect(store.payload.hidden).toBe(42);
        expect(ids(store)).toEqual([1, 2, 3]);
        expect((await service.undo({}, ID)).undone).toBe(false);
        expect(client.writeGuard.heldLocks()).toHaveLength(0)
    });

    test('an array with an inherited index element refuses the write before mutation', async () => {
        // The pre-write payload reads an index element through its prototype. The clone's index-only copy
        // materializes the inherited element as an own property and the JSON inverse flattens the custom
        // prototype, so both captures change what the array exposes — ownership — and the value-only
        // read-back comparison cannot see the difference. No faithful evidence exists: the write refuses
        // before mutation and the payload keeps its identity, its prototype and its hole.
        const store = createStore(false, threeRows());
        await store.ready();
        const proto    = Object.create(Array.prototype, {1: {value: 'inherited', enumerable: true}}),
              original = Object.setPrototypeOf(['own', , 10], proto);
        store.payload = original;
        const start  = store.startProjectionTransaction, set = store.set;
        let   starts = 0, calls = 0;
        store.startProjectionTransaction = function() {
            starts++;
            return start.call(this)
        };
        store.set = function(...args) {
            calls++;
            return set.apply(this, args)
        };
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replaced']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(starts).toBe(0);
            expect(calls).toBe(0);
            expect(store.payload).toBe(original);
            expect(Object.getPrototypeOf(store.payload)).toBe(proto);
            expect(Object.hasOwn(store.payload, 1)).toBe(false);   // the hole stays a hole
            expect(store.payload[1]).toBe('inherited');
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(0)
        } finally {
            delete store.startProjectionTransaction;
            delete store.set
        }
    });

    test('an array with a nonenumerable own index refuses the write before mutation', async () => {
        // The pre-write payload hides an own index from enumeration. The clone and the JSON inverse
        // re-enumerate it, so Object.keys changes across both captures while the value-only comparison
        // stays blind — the write refuses before mutation and the payload keeps its identity, its
        // descriptor and its key set.
        const store = createStore(false, threeRows());
        await store.ready();
        const original = Object.defineProperty([3, 4], 1, {enumerable: false});
        store.payload = original;
        const start  = store.startProjectionTransaction, set = store.set;
        let   starts = 0, calls = 0;
        store.startProjectionTransaction = function() {
            starts++;
            return start.call(this)
        };
        store.set = function(...args) {
            calls++;
            return set.apply(this, args)
        };
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replaced']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(starts).toBe(0);
            expect(calls).toBe(0);
            expect(store.payload).toBe(original);
            expect(Object.keys(store.payload)).toEqual(['0']);   // the key set is unchanged
            expect(Object.prototype.propertyIsEnumerable.call(store.payload, 1)).toBe(false);
            expect(store.payload[1]).toBe(4);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(0)
        } finally {
            delete store.startProjectionTransaction;
            delete store.set
        }
    });

    test('a frozen array stays admissible: the write publishes and undo restores it by value', async () => {
        // Freezing makes the indices nonwritable and nonconfigurable, but ownership, enumeration and
        // values survive both captures — the shape is value-preserving, so the write publishes and undo
        // restores the payload by value instead of refusing.
        const store = createStore(false, threeRows());
        await store.ready();
        store.payload = Object.freeze([1, [2, {x: null}]]);
        const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replaced']});
        expect(outcome.success).toBe(true);
        expect(stack().committed).toHaveLength(1);
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(store.payload).toEqual([1, [2, {x: null}]]);
        expect(ids(store)).toEqual([1, 2, 3])
    });

    test('an array with an enumerable accessor index refuses the write before mutation', async () => {
        // The pre-write payload carries an enumerable accessor index. The clone reads the current value
        // once and re-assigns it as a plain data property, the JSON inverse captures the same flattened
        // value and the value-only read-back accepts both — a published write would undo into a plain
        // data descriptor and silently lose the getter and the setter. No faithful evidence exists, so
        // the write refuses before mutation and the payload keeps its identity and its accessor.
        const store = createStore(false, threeRows());
        await store.ready();
        const original = Object.defineProperty([3, 4], 1, {
            enumerable: true,
            get() { return 4 },
            set(value) { this.lastWritten = value }
        });
        store.payload = original;
        const set   = store.set, start = store.startProjectionTransaction, reserve = transactionService.reserve;
        let   calls = 0, starts = 0, reservations = 0;
        store.set = function(...args) {
            calls++;
            return set.apply(this, args)
        };
        store.startProjectionTransaction = function() {
            starts++;
            return start.call(this)
        };
        transactionService.reserve = function(...args) {
            reservations++;
            return reserve.apply(this, args)
        };
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replaced']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(calls).toBe(0);                   // no setter runs
            expect(starts).toBe(0);                  // no scope starts
            expect(reservations).toBe(0);            // no transaction is admitted
            expect(store.payload).toBe(original);    // identity untouched
            const descriptor = Object.getOwnPropertyDescriptor(store.payload, 1);
            expect(descriptor?.get).toBeInstanceOf(Function);
            expect(descriptor?.set).toBeInstanceOf(Function);
            expect(descriptor?.enumerable).toBe(true);
            // The accessor still behaves as an accessor: the assignment runs the setter and the read
            // still returns the getter's value instead of the assigned one.
            store.payload[1] = 9;
            expect(store.payload.lastWritten).toBe(9);
            expect(store.payload[1]).toBe(4);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(0)
        } finally {
            delete store.set;
            delete store.startProjectionTransaction;
            delete transactionService.reserve
        }
    });

    test('an object with an enumerable accessor property refuses the write before mutation', async () => {
        // The same loss on a plain object: an enumerable accessor property is flattened into a plain
        // data property by both captures, so the write refuses before mutation and the accessor survives
        // with its identity and its descriptor.
        const store = createStore(false, threeRows());
        await store.ready();
        const original = Object.defineProperty({}, 'score', {
            enumerable: true,
            get() { return 4 },
            set(value) { this.lastWritten = value }
        });
        store.payload = original;
        const set   = store.set, start = store.startProjectionTransaction, reserve = transactionService.reserve;
        let   calls = 0, starts = 0, reservations = 0;
        store.set = function(...args) {
            calls++;
            return set.apply(this, args)
        };
        store.startProjectionTransaction = function() {
            starts++;
            return start.call(this)
        };
        transactionService.reserve = function(...args) {
            reservations++;
            return reserve.apply(this, args)
        };
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replaced']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(calls).toBe(0);
            expect(starts).toBe(0);
            expect(reservations).toBe(0);
            expect(store.payload).toBe(original);
            const descriptor = Object.getOwnPropertyDescriptor(store.payload, 'score');
            expect(descriptor?.get).toBeInstanceOf(Function);
            expect(descriptor?.set).toBeInstanceOf(Function);
            store.payload.score = 9;
            expect(store.payload.lastWritten).toBe(9);
            expect(store.payload.score).toBe(4);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(0)
        } finally {
            delete store.set;
            delete store.startProjectionTransaction;
            delete transactionService.reserve
        }
    });

    test('an enumerable accessor refuses the write before an armed setter runs', async () => {
        // An armed setter that applies the write and then throws proves the mutation chain is never
        // entered: the accessor shape is refused while the rollback evidence is captured, before any
        // reservation, scope or setter run — so no certified rollback can flatten the accessor either.
        const store = createStore(false, threeRows());
        await store.ready();
        const original = Object.defineProperty([3, 4], 1, {
            enumerable: true,
            get() { return 4 },
            set(value) { this.lastWritten = value }
        });
        store.payload = original;
        const set   = store.set, start = store.startProjectionTransaction;
        let   calls = 0, starts = 0;
        store.set = function(...args) {
            const result = set.apply(this, args);
            if (++calls === 1) {
                throw Error('setter interrupted')
            }
            return result
        };
        store.startProjectionTransaction = function() {
            starts++;
            return start.call(this)
        };
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replaced']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(calls).toBe(0);                   // the armed setter never runs
            expect(starts).toBe(0);
            expect(store.payload).toBe(original);
            const descriptor = Object.getOwnPropertyDescriptor(store.payload, 1);
            expect(descriptor?.get).toBeInstanceOf(Function);
            expect(descriptor?.set).toBeInstanceOf(Function);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(0)
        } finally {
            delete store.set;
            delete store.startProjectionTransaction
        }
    });

    test('an accessor nested under a plain data key refuses the write before mutation', async () => {
        // The evidence walk recurses through plain data properties, so an accessor anywhere in the
        // graph — here on a nested plain object — marks the key unverifiable and the write refuses
        // before mutation, leaving the nested accessor untouched.
        const store = createStore(false, threeRows());
        await store.ready();
        const inner = Object.defineProperty({open: 1}, 'score', {
            enumerable: true,
            get() { return 4 },
            set(value) { this.lastWritten = value }
        });
        const original = {node: inner};
        store.payload = original;
        const set   = store.set, start = store.startProjectionTransaction, reserve = transactionService.reserve;
        let   calls = 0, starts = 0, reservations = 0;
        store.set = function(...args) {
            calls++;
            return set.apply(this, args)
        };
        store.startProjectionTransaction = function() {
            starts++;
            return start.call(this)
        };
        transactionService.reserve = function(...args) {
            reservations++;
            return reserve.apply(this, args)
        };
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replaced']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(calls).toBe(0);
            expect(starts).toBe(0);
            expect(reservations).toBe(0);
            expect(store.payload).toBe(original);
            expect(store.payload.node).toBe(inner);
            const descriptor = Object.getOwnPropertyDescriptor(store.payload.node, 'score');
            expect(descriptor?.get).toBeInstanceOf(Function);
            expect(descriptor?.set).toBeInstanceOf(Function);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(0)
        } finally {
            delete store.set;
            delete store.startProjectionTransaction;
            delete transactionService.reserve
        }
    });

    test('an accessor-backed mirror suspension skips the emitting setter and retains the hold', async () => {
        // The mirror suspension is an accessor whose getter clears the Store suspension on its final
        // read — a read through a side-effecting accessor cannot certify a simultaneous state. The
        // event-capable setter is skipped: one setter invocation (the forward write), zero filter
        // events, applied: true with the hold retained.
        const store = createStore(false, threeRows(), {filters: [{property: 'status', value: 'healthy'}]});
        await store.ready();
        const mirror = store.allItems, set = store.set, end = store.endProjectionTransaction;
        let   armed  = false, calls = 0, events = 0, reads = 0, mirrorState = mirror.suspendEvents;
        Object.defineProperty(mirror, 'suspendEvents', {
            configurable: true,
            get() {
                if (armed && ++reads === 3) store.suspendEvents = false;
                return mirrorState
            },
            set(value) { mirrorState = value }
        });
        store.set = function(...args) { calls++; return set.apply(this, args) };
        store.on('filter', () => { events++ });
        store.endProjectionTransaction = function(scope, commit) {
            if (commit) { armed = true; reads = 0; throw Error('publication abort') }
            return end.call(this, scope, commit)
        };
        try {
            let caught;
            try { write(store, {filters: [{property: 'id', value: 2}]}) } catch (e) { caught = e }
            expect(caught?.message).toBe('publication abort');
            expect(calls).toBe(1);                        // the emitting setter never ran
            expect(events).toBe(0);                       // no filter event leaked
            expect(caught?.applied).toBe(true);
            expect(client.writeGuard.heldLocks()).toHaveLength(1)
        } finally {
            delete store.set;
            delete store.endProjectionTransaction;
            delete mirror.suspendEvents
        }
    });

    test('a data-backed mirror suspension setter still skips the emitting setter and retains the hold', async () => {
        // The mirror suspension is an accessor backed by a local variable whose setter clears the Store
        // suspension once armed. The certification boundary treats any accessor as uncertifiable, so the
        // event-capable setter is skipped and the disposition stays honest: applied: true, hold retained.
        const store = createStore(false, threeRows(), {filters: [{property: 'status', value: 'healthy'}]});
        await store.ready();
        const mirror = store.allItems, set = store.set, end = store.endProjectionTransaction;
        let   armed  = false, calls = 0, events = 0, mirrorState = mirror.suspendEvents;
        Object.defineProperty(mirror, 'suspendEvents', {
            configurable: true,
            get() { return mirrorState },
            set(value) {
                mirrorState = value;
                if (armed && value) store.suspendEvents = false
            }
        });
        store.set = function(...args) { calls++; return set.apply(this, args) };
        store.on('filter', () => { events++ });
        store.endProjectionTransaction = function(scope, commit) {
            if (commit) { armed = true; throw Error('publication abort') }
            return end.call(this, scope, commit)
        };
        try {
            let caught;
            try { write(store, {filters: [{property: 'id', value: 2}]}) } catch (e) { caught = e }
            expect(caught?.message).toBe('publication abort');
            expect(calls).toBe(1);
            expect(events).toBe(0);
            expect(caught?.applied).toBe(true);
            expect(client.writeGuard.heldLocks()).toHaveLength(1)
        } finally {
            delete store.set;
            delete store.endProjectionTransaction;
            delete mirror.suspendEvents
        }
    });

    test('recovery unwinds initial scopes and a finite cleanup-minted scope in LIFO order', async () => {
        // 101 scopes are opened by the start hook and exactly one more is minted by the first cleanup.
        // Initial scopes and minted work draw on separate budgets, so the single minted scope can never
        // strand an initial one: the unwind visits inner, minted, then every remaining initial scope
        // down to the outermost, the stack drains completely and the removed row is restored.
        const store = createStore(false, threeRows());
        await store.ready();
        const start  = store.startProjectionTransaction, end = store.endProjectionTransaction,
              labels = new Map(), visited = [];
        let minted = 0;
        store.startProjectionTransaction = function() {
            for (let i = 0; i < 101; i++) {
                labels.set(start.call(this), i);
                if (i === 0) this.remove(3)
            }
            throw Error('start refused')
        };
        store.endProjectionTransaction = function(scope, commit) {
            visited.push(labels.get(scope));
            const out = end.call(this, scope, commit);
            if (visited.length === 1) labels.set(start.call(this), 'minted-' + (++minted));
            return out
        };
        try {
            let caught;
            try { write(store, {filters: []}) } catch (e) { caught = e }
            expect(caught?.message).toBe('start refused');
            expect(visited).toHaveLength(102);
            expect(visited[0]).toBe(100);                  // innermost initial scope first
            expect(visited[1]).toBe('minted-1');           // the minted scope unwinds inside its outer
            expect(visited[visited.length - 1]).toBe(0);   // the outermost initial scope last
            expect(new Set(visited).size).toBe(visited.length);
            expect(store.projectionTransactionStack).toHaveLength(0);
            expect(ids(store)).toEqual([1, 2, 3])
        } finally {
            delete store.startProjectionTransaction;
            delete store.endProjectionTransaction;
            store.projectionTransactionStack.forEach(scope => end.call(store, scope, false))
        }
    });

    test('recovery still stops honestly when cleanups mint without bound', async () => {
        // 101 initial scopes with two scopes minted per close: the minted work exhausts the runaway
        // bound, the loop stops, and the outcome stays honestly unknown — applied: true with the hold
        // retained and the surviving scopes left visible.
        const store = createStore(false, threeRows());
        await store.ready();
        const start  = store.startProjectionTransaction, end = store.endProjectionTransaction,
              labels = new Map(), visited = [];
        let minted = 0;
        store.startProjectionTransaction = function() {
            for (let i = 0; i < 101; i++) labels.set(start.call(this), i);
            throw Error('start refused')
        };
        store.endProjectionTransaction = function(scope, commit) {
            visited.push(labels.get(scope));
            const out = end.call(this, scope, commit);
            labels.set(start.call(this), 'minted-' + (++minted));
            labels.set(start.call(this), 'minted-' + (++minted));
            return out
        };
        try {
            let caught;
            try { write(store, {filters: []}) } catch (e) { caught = e }
            expect(caught?.message).toBe('start refused');
            expect(visited).toHaveLength(101);             // the runaway bound stops the loop
            expect(store.projectionTransactionStack.length).toBe(202);
            expect(caught?.applied).toBe(true);
            expect(client.writeGuard.heldLocks()).toHaveLength(1)
        } finally {
            delete store.startProjectionTransaction;
            delete store.endProjectionTransaction;
            store.projectionTransactionStack.forEach(scope => end.call(store, scope, false))
        }
    })

    test('recovery visits late finite mints without stranding the initial scopes below them', async () => {
        // 101 scopes are opened by the start hook and the row is removed right after the outermost opens.
        // The cleanups mint one scope after closing initial scope 100 and a second after closing initial
        // scope 1 — both after the runaway bound's worth of visits has accumulated. Initial scopes draw on
        // their own finite allowance and minted scopes on their own cap, so every scope is visited exactly
        // once: the stack drains completely and the removed row is restored.
        const store = createStore(false, threeRows());
        await store.ready();
        const start  = store.startProjectionTransaction, end = store.endProjectionTransaction,
              labels = new Map(), visited = [];
        let   latest = 0;
        const mint   = () => labels.set(start.call(store), 'minted-' + (++latest));
        store.startProjectionTransaction = function() {
            for (let i = 0; i < 101; i++) {
                labels.set(start.call(this), i);
                if (i === 0) this.remove(3)
            }
            throw Error('start refused')
        };
        store.endProjectionTransaction = function(scope, commit) {
            const label = labels.get(scope);
            visited.push(label);
            const out = end.call(this, scope, commit);
            if (label === 100 || label === 1) mint();
            return out
        };
        try {
            let caught;
            try { write(store, {filters: []}) } catch (e) { caught = e }
            expect(caught?.message).toBe('start refused');
            expect(caught?.applied).toBe(true);
            expect(visited).toHaveLength(103);
            expect(new Set(visited).size).toBe(visited.length);
            expect(store.projectionTransactionStack).toHaveLength(0);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(client.writeGuard.heldLocks()).toHaveLength(1)
        } finally {
            delete store.startProjectionTransaction;
            delete store.endProjectionTransaction;
            store.projectionTransactionStack.forEach(scope => end.call(store, scope, false))
        }
    });

    test('recovery visits a single scope minted after the outermost close', async () => {
        // The only mint happens after the outermost initial scope closes — the last initial visit. The
        // minted scope draws on its own cap rather than the exhausted visit count, so it is visited too:
        // the stack drains completely and the removed row is restored.
        const store = createStore(false, threeRows());
        await store.ready();
        const start  = store.startProjectionTransaction, end = store.endProjectionTransaction,
              labels = new Map(), visited = [];
        let   latest = 0;
        const mint   = () => labels.set(start.call(store), 'minted-' + (++latest));
        store.startProjectionTransaction = function() {
            for (let i = 0; i < 101; i++) {
                labels.set(start.call(this), i);
                if (i === 0) this.remove(3)
            }
            throw Error('start refused')
        };
        store.endProjectionTransaction = function(scope, commit) {
            const label = labels.get(scope);
            visited.push(label);
            const out = end.call(this, scope, commit);
            if (label === 0) mint();
            return out
        };
        try {
            let caught;
            try { write(store, {filters: []}) } catch (e) { caught = e }
            expect(caught?.message).toBe('start refused');
            expect(visited).toHaveLength(102);
            expect(visited[visited.length - 1]).toBe('minted-1');
            expect(store.projectionTransactionStack).toHaveLength(0);
            expect(ids(store)).toEqual([1, 2, 3])
        } finally {
            delete store.startProjectionTransaction;
            delete store.endProjectionTransaction;
            store.projectionTransactionStack.forEach(scope => end.call(store, scope, false))
        }
    });

    test('recovery visits a scope minted by a throwing cleanup before the next outer scope', async () => {
        // The end hook for the innermost initial scope mints a child and throws before popping: the
        // failed scope is attempted exactly once and retained on the stack, the minted child unwinds
        // before the next outer scope, and a second mint after closing initial scope 2 is visited as
        // well. The outermost close still restores the removed row.
        const store = createStore(false, threeRows());
        await store.ready();
        const start  = store.startProjectionTransaction, end = store.endProjectionTransaction,
              labels = new Map(), visited = [];
        let   latest = 0;
        const mint   = () => labels.set(start.call(store), 'minted-' + (++latest));
        store.startProjectionTransaction = function() {
            for (let i = 0; i < 5; i++) {
                labels.set(start.call(this), i);
                if (i === 0) this.remove(3)
            }
            throw Error('start refused')
        };
        store.endProjectionTransaction = function(scope, commit) {
            const label = labels.get(scope);
            visited.push(label);
            if (label === 4) {
                mint();
                throw Error('cleanup failed')
            }
            const out = end.call(this, scope, commit);
            if (label === 2) mint();
            return out
        };
        try {
            let caught;
            try { write(store, {filters: []}) } catch (e) { caught = e }
            expect(caught?.message).toBe('start refused');
            expect(visited).toEqual([4, 'minted-1', 3, 2, 'minted-2', 1, 0]);
            // The failed scope is retained and was attempted exactly once.
            expect(store.projectionTransactionStack.map(scope => labels.get(scope))).toEqual([4]);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(client.writeGuard.heldLocks()).toHaveLength(1)
        } finally {
            delete store.startProjectionTransaction;
            delete store.endProjectionTransaction;
            store.projectionTransactionStack.forEach(scope => end.call(store, scope, false))
        }
    })

    test('a Proxy whose descriptor trap mutates and throws during the evidence walk refuses with the hold retained', async () => {
        // The evidence walk reads each own key's descriptor on the live payload, so a Proxy trap fires
        // inside the capture. A trap that mutates the target and throws means the capture itself may have
        // changed live state: the refusal must not claim a clean pre-mutation state with the hold
        // released over a changed payload. The write refuses with applied: true, the 'unknown'
        // disposition and the hold retained, while the payload keeps its identity and no reservation,
        // scope start, setter or event runs.
        const store = createStore(false, threeRows());
        await store.ready();
        const target          = {reading: 6};
        let   descriptorReads = 0;
        const payload         = new Proxy(target, {
            getOwnPropertyDescriptor(obj, key) {
                if (key === 'reading' && ++descriptorReads === 3) {
                    obj.reading++;
                    throw Error('descriptor read interrupted')
                }
                return Reflect.getOwnPropertyDescriptor(obj, key)
            }
        });
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);           // the capture may have mutated live state
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            expect(target.reading).toBe(7);               // the trap really mutated the live payload
            expect(store.payload).toBe(payload);          // identity preserved
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            // The disposition is 'unknown', never a clean pre-mutation claim: the hold is retained.
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('a passive Proxy payload keeps publishing and undoing by value', async () => {
        // A Proxy whose traps have no side effects reads exactly like its target: the preflight, clone,
        // walk and live re-verification all see the same values, so the write publishes and undoes by
        // value with no false refusal. The restored value is the plain clone — the trap behavior itself
        // is not preserved across undo, the documented boundary of the value-only inverse.
        const store = createStore(false, threeRows());
        await store.ready();
        const target  = {reading: 6};
        const payload = new Proxy(target, {
            getOwnPropertyDescriptor(obj, key) {
                return Reflect.getOwnPropertyDescriptor(obj, key)
            }
        });
        store.payload = payload;
        const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
        expect(outcome.success).toBe(true);
        expect(target.reading).toBe(6);
        const undone = await service.undo({}, ID);
        expect(undone.undone).toBe(true);
        expect(store.payload).toEqual({reading: 6});
        expect(store.payload).not.toBe(payload)           // the restored value is the plain clone
    });

    test('an inherited object getter refuses the write before mutation without being read', async () => {
        // The pre-write payload resolves a getter through its prototype. The clone copies own keys into
        // a plain object and the JSON inverse carries own enumerable values only, so both captures lose
        // the inherited behavior while every value-only check certifies fidelity. The evidence walk
        // inspects the prototype chain through descriptors on the prototype objects — never through
        // property reads — so the write refuses before mutation and the counting getter records zero
        // reads by the service.
        const store = createStore(false, threeRows());
        await store.ready();
        let   reads = 0;
        const proto = {};
        Object.defineProperty(proto, 'inherited', {enumerable: true, configurable: true, get() { reads++; return 7 }});
        const payload = Object.assign(Object.create(proto), {value: 6});
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(reads).toBe(0);                         // the detection never invoked the getter
            expect(store.payload).toBe(payload);
            expect(payload.value).toBe(6);
            expect(typeof Object.getOwnPropertyDescriptor(proto, 'inherited')?.get).toBe('function');
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(0)   // clean shape refusal: pre-mutation release
        } finally {
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('a chain accessor shadowed by an own data property stays admissible', async () => {
        // Property-read resolution: the own data property shadows the chain accessor, so reads resolve
        // identically on the live payload and the restored clone. The chain walk skips shadowed entries,
        // the write publishes and undoes by value, and the shadowed getter is never invoked.
        const store = createStore(false, threeRows());
        await store.ready();
        let   reads = 0;
        const proto = {};
        Object.defineProperty(proto, 'inherited', {enumerable: true, configurable: true, get() { reads++; return 7 }});
        const payload = Object.assign(Object.create(proto), {value: 6});
        Object.defineProperty(payload, 'inherited', {value: 5, enumerable: true, configurable: true, writable: true});
        store.payload = payload;
        const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
        expect(outcome.success).toBe(true);
        const undone = await service.undo({}, ID);
        expect(undone.undone).toBe(true);
        expect(reads).toBe(0);
        expect(store.payload).toEqual({value: 6, inherited: 5})
    });

    test('an accessor deeper in the prototype chain still refuses the write before mutation', async () => {
        // The chain walk inspects every prototype between the value and Object.prototype, not just the
        // direct one: an accessor two levels up is lost by the clone all the same, so the graph is
        // unverifiable and the write refuses before mutation without invoking the getter.
        const store = createStore(false, threeRows());
        await store.ready();
        let   reads = 0;
        const inner = {};
        Object.defineProperty(inner, 'deep', {enumerable: true, configurable: true, get() { reads++; return 9 }});
        const payload = Object.assign(Object.create(Object.create(inner)), {value: 6});
        store.payload = payload;
        const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
        expect(outcome.success).toBe(false);
        expect(outcome.reason).toMatch(/^inverse-unavailable/);
        expect(reads).toBe(0);
        expect(store.payload).toBe(payload);
        expect(ids(store)).toEqual([1, 2, 3]);
        expect(stack().committed).toHaveLength(0);
        expect(client.writeGuard.heldLocks()).toHaveLength(0)
    });

    test('a Proxy whose prototype trap mutates and throws during the chain introspection refuses with the hold retained', async () => {
        // The capture reads the live payload's prototype through getPrototypeOf, so a Proxy trap
        // fires there too. The trap stays passive through the preflight, clone and flag-basis
        // prototype reads (the first three calls) and mutates-and-throws on the walk's type read
        // (the fourth call): the capture is tainted, and the refusal keeps the hold with applied: true
        // instead of claiming a clean pre-mutation state.
        const store = createStore(false, threeRows());
        await store.ready();
        const target     = {reading: 6};
        let   protoReads = 0;
        const payload    = new Proxy(target, {
            getPrototypeOf(obj) {
                if (++protoReads >= 4) {
                    obj.reading++;
                    throw Error('chain introspection interrupted')
                }
                return Reflect.getPrototypeOf(obj)
            }
        });
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);
            expect(protoReads).toBeGreaterThanOrEqual(4);  // the introspection call really fired
            expect(target.reading).toBe(7);
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(store.payload).toBe(payload);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('a capture-time silent mutation is caught by the post-evidence live re-verification', async () => {
        // A trap that mutates the target without throwing during the walk leaves both captures stale:
        // the preflight and the clone predate the walk, so the fidelity comparison still certifies.
        // The live re-verification re-reads each requested key against the independent snapshot before
        // the reservation is admitted and refuses with the hold retained and applied: true.
        const store = createStore(false, threeRows());
        await store.ready();
        const target          = {reading: 6};
        let   descriptorReads = 0;
        const payload         = new Proxy(target, {
            getOwnPropertyDescriptor(obj, key) {
                if (key === 'reading' && ++descriptorReads === 3) {
                    obj.reading++                          // silent: no throw
                }
                return Reflect.getOwnPropertyDescriptor(obj, key)
            }
        });
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);
            expect(target.reading).toBe(7);
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);                  // refused before the reservation is admitted
            expect(store.payload).toBe(payload);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('an enumerable throwing getter taints the preflight refusal with the hold retained', async () => {
        // The JSON preflight reads the live payload through user-invocable code. A getter that throws
        // may have mutated live state before throwing, so the refusal that follows cannot claim a clean
        // pre-mutation state: applied: true, the 'unknown' disposition and the hold retained.
        const store = createStore(false, threeRows());
        await store.ready();
        let   sideEffects = 0;
        const payload     = {value: 6};
        Object.defineProperty(payload, 'reading', {enumerable: true, configurable: true, get() {
            sideEffects++;
            throw Error('getter interrupted')
        }});
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);
            expect(sideEffects).toBeGreaterThanOrEqual(1); // the getter really ran during the capture
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(store.payload).toBe(payload);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    })

    test('a prototype descriptor trap that mutates without throwing still taints the refusal', async () => {
        // The chain introspection reads descriptors on the prototype objects, so a Proxy prototype fires
        // its trap there. A trap that mutates the live payload and returns normally — handing back an
        // accessor descriptor that marks the graph unverifiable — exits the walk before any later check
        // can notice the mutation, so the refusal itself re-verifies the live requested-key surface
        // against the independent preflight capture: the write refuses with applied: true, the 'unknown'
        // disposition and the hold retained, never a clean pre-mutation release over a changed payload.
        const store = createStore(false, threeRows());
        await store.ready();
        const key    = Symbol('calibration');
        const parent = {};
        Object.defineProperty(parent, key, {get() { return 8 }});
        const proto = new Proxy(parent, {
            getOwnPropertyDescriptor(target, name) {
                if (name === key) {
                    payload.sample++
                }
                return Reflect.getOwnPropertyDescriptor(target, name)
            }
        });
        const payload = Object.assign(Object.create(proto), {sample: 3});
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);           // the capture may have mutated live state
            expect(payload.sample).toBe(4);               // the trap really mutated the live payload
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);          // identity preserved
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            // The disposition is 'unknown', never a clean pre-mutation claim: the hold is retained.
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('a re-verification read that mutates an already-checked key taints the admission', async () => {
        // The live re-verification re-reads each requested key against the independent snapshot, but a
        // read can mutate a key the SAME pass already checked — invisible to that pass and visible only
        // to a later one. The pass therefore repeats until the readings stabilize: a Proxy get trap that
        // fires on the 'last' read during the first pass and rewrites the already-verified 'first' is
        // caught by the next pass, and the write refuses with applied: true, the 'unknown' disposition
        // and the hold retained instead of admitting a reservation over a mutated payload.
        const store = createStore(false, threeRows());
        await store.ready();
        const raw         = {first: 3, last: 4};
        const getFidelity = service.getInverseFidelityRefusal;
        let   armed       = false;
        service.getInverseFidelityRefusal = function(...args) {
            const refusal = getFidelity.apply(this, args);
            armed = !refusal;
            return refusal
        };
        const payload = new Proxy(raw, {
            get(target, key, receiver) {
                if (armed && key === 'last') {
                    target.first = 9;
                    armed = false
                }
                return Reflect.get(target, key, receiver)
            }
        });
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);
            expect(raw.first).toBe(9);                    // the trap really mutated the live payload
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);                 // refused before the reservation is admitted
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            service.getInverseFidelityRefusal = getFidelity;
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('an endpoint read that throws outside the capture window taints the refusal', async () => {
        // The rollback-evidence capture reads every requested key through the property endpoint, and that
        // read runs user-invocable code outside the clone and walk guards. A store accessor that mutates
        // the payload and throws on its SECOND read — the first read happened inside the JSON preflight —
        // must not escape into the pre-mutation catch path: the throw taints the capture and the refusal
        // keeps the hold with applied: true and the 'unknown' disposition, never a clean pre-mutation
        // claim over a payload the endpoint read itself changed.
        const store = createStore(false, threeRows());
        await store.ready();
        const payload = {sample: 3};
        let   reads   = 0;
        Object.defineProperty(store, 'side', {configurable: true, get() {
            if (++reads === 2) {
                payload.sample = 9;
                throw Error('second endpoint read interrupted')
            }
            return 0
        }});
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement'], side: 1});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);
            expect(payload.sample).toBe(9);               // the throwing read really mutated the payload
            expect(reads).toBe(2);
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            delete store.side;
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('an inherited plain data property refuses the write cleanly at capture', async () => {
        // The clone copies own keys into a plain object and the JSON inverse carries own enumerable
        // values only, so a plain data property living on a prototype between the value and
        // Object.prototype is lost on undo while every value-only check certifies fidelity. Preserving it
        // would require the inverse to carry prototype state, which the data-not-code reverse descriptor
        // cannot represent, so the chain walk marks any unshadowed chain-carried key — data or accessor —
        // and the write refuses before mutation: no user code runs, the hold releases clean, and the
        // payload keeps its prototype and its inherited value untouched.
        const store = createStore(false, threeRows());
        await store.ready();
        const payload = Object.assign(Object.create({confidence: 7}), {sample: 3});
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);
            expect(store.payload.confidence).toBe(7);      // the inherited value survives untouched
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(0)   // clean shape refusal: pre-mutation release
        } finally {
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('an array whose prototype is not Array.prototype refuses the write cleanly at capture', async () => {
        // The clone's index-only copy always carries Array.prototype, so an array living on an alternate
        // prototype loses that identity on undo — the restored array silently becomes a standard array
        // while every value-only check certifies fidelity. The inverse cannot restore prototype identity,
        // so the chain walk marks the alternate prototype's own keys and the write refuses before
        // mutation: the payload keeps its alternate prototype untouched and the hold releases clean.
        const store = createStore(false, threeRows());
        await store.ready();
        const alternate = Object.create(Object.prototype, {
            constructor: {value: Array},
            entries    : {value: Array.prototype.entries}
        });
        const payload = Object.setPrototypeOf([1, 2], alternate);
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            // Identity and prototype are compared as booleans: the assertion library formats array values
            // through Array.prototype methods, which an alternate-prototype array does not carry.
            expect(store.payload === payload).toBe(true);
            expect(Object.getPrototypeOf(store.payload) === alternate).toBe(true);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(0)   // clean shape refusal: pre-mutation release
        } finally {
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    })

    test('a final-pass read that mutates an already-checked key taints the admission before the reservation', async () => {
        // The admission stability passes read each requested key through user-invocable code, and a read
        // can mutate a key the SAME pass already checked — invisible to every pass. The reservation is
        // part of the evidence window, not a fresh unverified read, so the live surface is compared once
        // more against the independent clone basis through descriptors alone before it is admitted. A
        // Proxy get trap that fires on the third 'tail' read — inside the final pass, after 'first' was
        // already verified — rewrites the backing 'first'; the descriptor re-verification sees the
        // diverged value and refuses with applied: true, the 'unknown' disposition and the hold
        // retained, before any reservation is admitted.
        const store = createStore(false, threeRows());
        await store.ready();
        const raw         = {first: 3, tail: 4};
        const getFidelity = service.getInverseFidelityRefusal;
        let   armed       = false, reads = 0;
        service.getInverseFidelityRefusal = function(...args) {
            const refusal = getFidelity.apply(this, args);
            armed = !refusal;
            return refusal
        };
        const payload = new Proxy(raw, {
            get(target, key, receiver) {
                if (armed && key === 'tail' && ++reads === 3) {
                    raw.first = 9
                }
                return Reflect.get(target, key, receiver)
            }
        });
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);
            expect(raw.first).toBe(9);                    // the trap really mutated the live payload
            expect(reads).toBe(3);                        // exactly the three stability passes read 'tail'
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);                 // refused before the reservation is admitted
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            service.getInverseFidelityRefusal = getFidelity;
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('a mutation scheduled after the final verified pass still publishes and undoes by value', async () => {
        // Control for the evidence window: the mutation fires on the FOURTH 'tail' read, which no pass
        // makes — the three stability passes read 'tail' exactly three times and the descriptor
        // re-verification before the reservation reads no property gets — so the write publishes over
        // an unchanged surface and undoes by value. The deferred mutation lands only when the detached
        // old payload object is read again after the undo, where it can no longer affect the restored
        // store state.
        const store = createStore(false, threeRows());
        await store.ready();
        const raw         = {first: 3, tail: 4};
        const getFidelity = service.getInverseFidelityRefusal;
        let   armed       = false, reads = 0;
        service.getInverseFidelityRefusal = function(...args) {
            const refusal = getFidelity.apply(this, args);
            armed = !refusal;
            return refusal
        };
        const payload = new Proxy(raw, {
            get(target, key, receiver) {
                if (armed && key === 'tail' && ++reads === 4) {
                    raw.first = 9
                }
                return Reflect.get(target, key, receiver)
            }
        });
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(true);
            expect(raw.first).toBe(3);                    // the mutation has not fired inside the window
            expect(reads).toBe(3);
            expect(reservations).toBe(1);
            expect(sets).toBe(1);
            expect((await service.undo({}, ID)).undone).toBe(true);
            expect(store.payload.first).toBe(3);          // restored by value
            expect(reads).toBe(3);                        // the undo read no payload gets either
            void payload.tail;                            // the deferred fourth read, on the detached object
            expect(reads).toBe(4);
            expect(raw.first).toBe(9);
            expect(store.payload.first).toBe(3)           // the restored store state is unaffected
        } finally {
            service.getInverseFidelityRefusal = getFidelity;
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('a refusal comparison that mutates an already-compared key taints the refusal', async () => {
        // The refusal re-verifies the live requested-key surface against the captured bases before
        // choosing the disposition, and that comparison reads through user-invocable code too. A Proxy
        // get trap that fires on the 'tail' read during the first comparison pass rewrites the
        // already-compared 'first'; the repeated passes see the divergence, and the refusal keeps the
        // hold with applied: true and the 'unknown' disposition instead of releasing cleanly over a
        // payload its own comparison changed. The nonenumerable own key is what forces the fidelity
        // refusal in the first place: the JSON inverse cannot carry it while the clone snapshot can.
        const store = createStore(false, threeRows());
        await store.ready();
        const raw = {first: 3, tail: 4};
        Object.defineProperty(raw, 'hidden', {value: 8});
        const getFidelity = service.getInverseFidelityRefusal;
        let   armed       = false, reads = 0;
        service.getInverseFidelityRefusal = function(...args) {
            const refusal = getFidelity.apply(this, args);
            armed = Boolean(refusal);
            return refusal
        };
        const payload = new Proxy(raw, {
            get(target, key, receiver) {
                if (armed && key === 'tail') {
                    reads++;
                    raw.first = 9
                }
                return Reflect.get(target, key, receiver)
            }
        });
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);
            expect(raw.first).toBe(9);                    // the comparison's own read mutated the payload
            expect(reads).toBe(1);                        // the second pass diverges on 'first' before 'tail'
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            service.getInverseFidelityRefusal = getFidelity;
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('an unchanged nonenumerable own data property still releases the refusal cleanly', async () => {
        // Control for the descriptor-basis re-verification: the clone snapshot re-enumerates
        // nonenumerable keys, so comparing the live surface against the clone's own flags would read
        // a representation loss as a mutation and false-taint every clean refusal. The descriptor
        // comparison checks enumerability against the flags the capture recorded for each key, not
        // against the clone's re-enumerated flags, so an unchanged hidden value matches its basis and
        // the refusal keeps its clean pre-mutation release.
        const store = createStore(false, threeRows());
        await store.ready();
        const raw = {public: 3};
        Object.defineProperty(raw, 'calibration', {value: 7, configurable: true});
        const payload = new Proxy(raw, {
            ownKeys(target) {
                return Reflect.ownKeys(target)
            }
        });
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(store.payload.calibration).toBe(7);   // directly readable, never enumerated
            expect(Object.keys(raw)).toEqual(['public']);
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(0);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-release', mutationDisposition: 'pre-mutation'
            })
        } finally {
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('a nonenumerable own data property changed during the walk taints the refusal', async () => {
        // The value-only comparisons walk Object.keys, so a configurable nonenumerable own data
        // property is invisible to them while remaining directly readable. The refusal re-verification
        // therefore also compares the live surface against the independent clone basis descriptor by
        // descriptor: a Proxy ownKeys trap that rewrites the hidden value during the evidence walk is
        // caught — the write refuses with applied: true, the 'unknown' disposition and the hold
        // retained — even though the key never appears in any enumerable comparison.
        const store = createStore(false, threeRows());
        await store.ready();
        const raw = {public: 3};
        Object.defineProperty(raw, 'calibration', {value: 7, configurable: true});
        const walk   = service.hasUnevidencedKey;
        let   inWalk = false, writes = 0;
        service.hasUnevidencedKey = function(...args) {
            inWalk = true;
            try {
                return walk.apply(this, args)
            } finally {
                inWalk = false
            }
        };
        const payload = new Proxy(raw, {
            ownKeys(target) {
                if (inWalk && writes++ === 0) {
                    Object.defineProperty(target, 'calibration', {value: 19})
                }
                return Reflect.ownKeys(target)
            }
        });
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);
            expect(store.payload.calibration).toBe(19);  // directly readable, never enumerated
            expect(Object.keys(raw)).toEqual(['public']);
            expect(writes).toBe(1);
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            service.hasUnevidencedKey = walk;
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('a hidden value change that also exposes the key taints the refusal through both bases', async () => {
        // Control for the descriptor basis: when the walk's ownKeys trap rewrites the hidden value AND
        // makes the key enumerable, the value-only comparison sees the newly enumerable key on its own
        // — the refusal taints through the JSON preflight basis already, and the descriptor comparison
        // agrees. The disposition is the same tainted refusal, never a clean release.
        const store = createStore(false, threeRows());
        await store.ready();
        const raw = {public: 3};
        Object.defineProperty(raw, 'calibration', {value: 7, configurable: true});
        const walk   = service.hasUnevidencedKey;
        let   inWalk = false, writes = 0;
        service.hasUnevidencedKey = function(...args) {
            inWalk = true;
            try {
                return walk.apply(this, args)
            } finally {
                inWalk = false
            }
        };
        const payload = new Proxy(raw, {
            ownKeys(target) {
                if (inWalk && writes++ === 0) {
                    Object.defineProperty(target, 'calibration', {value: 19, enumerable: true})
                }
                return Reflect.ownKeys(target)
            }
        });
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);
            expect(store.payload.calibration).toBe(19);
            expect(Object.keys(raw)).toEqual(['public', 'calibration']);
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            service.hasUnevidencedKey = walk;
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('a projection-order hook that changes the payload and throws routes to the tainted refusal', async () => {
        // The projection-order hook is instance code inside the evidence window and runs before the
        // rollback evidence exists. A hook that mutates the live payload and then throws must not
        // escape into the pre-mutation catch path: the failure is re-verified against the JSON
        // preflight basis, the divergence taints the capture, and the write returns the tainted
        // refusal — applied: true, the 'unknown' disposition, the hold retained — instead of
        // propagating the error with a clean release over a changed payload. A hook that throws
        // without changing the surface keeps its pinned clean release (see the capture-exception
        // test above).
        const store = createStore(false, threeRows());
        await store.ready();
        const payload = {sample: 3};
        store.payload = payload;
        store.captureProjectionOrder = () => {
            payload.sample = 9;
            throw new Error('captureProjectionOrder failed')
        };
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);
            expect(payload.sample).toBe(9);               // the hook really mutated the live payload
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            delete store.captureProjectionOrder;
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('a keyless intermediate prototype refuses the write cleanly at capture', async () => {
        // The clone's copy carries only the standard prototype, so a keyless intermediate prototype
        // loses its identity on undo while every value-only check certifies fidelity — the restored
        // value would silently stand on a different prototype. The chain walk therefore marks a chain
        // whose every segment carries zero own keys: the key-shadowing analysis has nothing to certify
        // there, and the segments' only observable state is the identity the JSON inverse cannot
        // carry. The write refuses before mutation — the payload keeps its original prototype
        // untouched and the hold releases clean. Chains that do carry keys stay governed by the
        // key-shadowing rule (see the shadowed chain accessor test above).
        for (const isArray of [false, true]) {
            const store = createStore(false, threeRows());
            await store.ready();
            const standard = isArray ? Array.prototype : Object.prototype;
            const payload  = isArray ? [3] : {0: 3};
            const parent   = Object.create(standard);
            Object.setPrototypeOf(payload, parent);
            store.payload = payload;
            const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
            let   starts = 0, sets = 0, reservations = 0, events = 0;
            store.startProjectionTransaction = function() { starts++; return start.call(this) };
            store.set = function(...args) { sets++; return set.apply(this, args) };
            transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
            store.on('filter', () => { events++ });
            try {
                const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
                expect(outcome.success).toBe(false);
                expect(outcome.reason).toMatch(/^inverse-unavailable/);
                expect(starts).toBe(0);
                expect(sets).toBe(0);
                expect(reservations).toBe(0);
                expect(events).toBe(0);
                // Identity and prototype are compared as booleans: the assertion library formats array
                // values through Array.prototype methods, which the alternate chain may not carry.
                expect(store.payload === payload).toBe(true);
                expect(Object.getPrototypeOf(store.payload) === parent).toBe(true);
                expect(ids(store)).toEqual([1, 2, 3]);
                expect(stack().committed).toHaveLength(0);
                expect((await service.undo({}, ID)).undone).toBe(false);
                expect(client.writeGuard.heldLocks()).toHaveLength(0)   // clean shape refusal: pre-mutation release
            } finally {
                delete store.startProjectionTransaction;
                delete store.set;
                delete transactionService.reserve
            }
        }
    })

    test('a descriptor-window read that mutates an already-checked key on a later pass taints the admission', async () => {
        // The pre-reservation descriptor window compares the live surface against the clone basis in
        // bounded passes, and each pass compares in both key orders: a read can mutate a key the same
        // sub-comparison already checked, so the opposite order re-checks that key within the same
        // pass. A Proxy getOwnPropertyDescriptor trap that fires on the third window read — inside a
        // forward sub-comparison, after 'first' was already verified — rewrites the backing value; the
        // following reverse sub-comparison sees the diverged value and refuses with applied: true, the
        // 'unknown' disposition and the hold retained, before any reservation is admitted.
        const store = createStore(false, threeRows());
        await store.ready();
        const first  = {value: 3};
        const verify = service.getCaptureWindowDivergence;
        let   active = false, reads = 0;
        service.getCaptureWindowDivergence = function(options) {
            active = !!options.snapshot && !options.inverse;
            try {
                return verify.call(this, options)
            } finally {
                active = false
            }
        };
        const payload = {first, tail: new Proxy({marker: 4}, {
            getOwnPropertyDescriptor(target, key) {
                if (active && key === 'marker' && ++reads === 3) {
                    first.value = 9
                }
                return Reflect.getOwnPropertyDescriptor(target, key)
            }
        })};
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);
            expect(first.value).toBe(9);                  // the trap really mutated the live payload
            expect(reads).toBe(4);                        // two passes x both key orders read 'marker'
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);                 // refused before the reservation is admitted
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            service.getCaptureWindowDivergence = verify;
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('an ownKeys trap that mutates an already-checked key on a later pass taints the admission', async () => {
        // Same window contract through the ownKeys trap instead of getOwnPropertyDescriptor: the trap
        // fires on the third window read, inside a forward sub-comparison after 'first' was verified,
        // and the reverse sub-comparison of the same pass re-reads 'first' and sees the diverged
        // value, so the write refuses before the reservation with the hold retained.
        const store = createStore(false, threeRows());
        await store.ready();
        const first  = {value: 3};
        const verify = service.getCaptureWindowDivergence;
        let   active = false, reads = 0;
        service.getCaptureWindowDivergence = function(options) {
            active = !!options.snapshot && !options.inverse;
            try {
                return verify.call(this, options)
            } finally {
                active = false
            }
        };
        const payload = {first, tail: new Proxy({marker: 4}, {
            ownKeys(target) {
                if (active && ++reads === 3) {
                    first.value = 9
                }
                return Reflect.ownKeys(target)
            }
        })};
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);
            expect(first.value).toBe(9);
            expect(reads).toBe(4);
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            service.getCaptureWindowDivergence = verify;
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('a descriptor-window read that flips an enumerability flag taints the admission', async () => {
        // Enumerability is reader-visible state — it shapes the Object.keys view — so it belongs to the
        // descriptor basis. The basis records the flag each key carried at capture time (the clone
        // re-enumerates what it copies, so its own flags cannot serve). A Proxy getOwnPropertyDescriptor
        // trap that makes 'value' nonenumerable on the first window read, after 'first' was compared in
        // that sub-comparison, is seen by the reverse sub-comparison of the same pass: the live flag no
        // longer matches the recorded one, and the write refuses with the hold retained even though
        // the value itself never changed.
        const store = createStore(false, threeRows());
        await store.ready();
        const first  = {value: 3};
        const verify = service.getCaptureWindowDivergence;
        let   active = false, reads = 0;
        service.getCaptureWindowDivergence = function(options) {
            active = !!options.snapshot && !options.inverse;
            try {
                return verify.call(this, options)
            } finally {
                active = false
            }
        };
        const payload = {first, tail: new Proxy({marker: 4}, {
            getOwnPropertyDescriptor(target, key) {
                if (active && key === 'marker' && ++reads === 1) {
                    Object.defineProperty(first, 'value', {enumerable: false})
                }
                return Reflect.getOwnPropertyDescriptor(target, key)
            }
        })};
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);
            expect(first.value).toBe(3);                  // the value never changed — only the flag did
            expect(Object.keys(first)).toEqual([]);        // the key left the enumerable view
            expect(reads).toBe(2);
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            service.getCaptureWindowDivergence = verify;
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('a descriptor-window read that writes and then throws routes to one tainted refusal', async () => {
        // A descriptor read runs payload-controlled trap code, and a trap can mutate live state before
        // throwing. The window contains the throw and marks the surface diverged, so the write returns
        // the tainted refusal — applied: true, one 'unknown' disposition, the hold retained — instead of
        // propagating the error into the pre-mutation catch path, which would report a clean release
        // over a changed document and choose the disposition twice.
        const store = createStore(false, threeRows());
        await store.ready();
        const first  = {value: 3};
        const verify = service.getCaptureWindowDivergence;
        let   active = false, reads = 0;
        service.getCaptureWindowDivergence = function(options) {
            active = !!options.snapshot && !options.inverse;
            try {
                return verify.call(this, options)
            } finally {
                active = false
            }
        };
        const payload = {first, tail: new Proxy({marker: 4}, {
            getOwnPropertyDescriptor(target, key) {
                if (active && key === 'marker' && ++reads === 1) {
                    first.value = 9;
                    throw new Error('descriptor read failed')
                }
                return Reflect.getOwnPropertyDescriptor(target, key)
            }
        })};
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);          // returned, not thrown
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);
            expect(first.value).toBe(9);                  // the trap really mutated before throwing
            expect(reads).toBe(1);
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            service.getCaptureWindowDivergence = verify;
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('a keyless prototype over a keyed segment refuses the write cleanly at capture', async () => {
        // The clone copies own keys into a fresh plain object, so every prototype between the value and
        // Object.prototype is replaced on undo. A keyless segment carries no keys for the shadowing
        // analysis to certify, so its only observable state is its identity — which the JSON inverse
        // cannot carry. A chain that mixes a keyless segment with a keyed segment carrying a data key
        // therefore marks the graph unverifiable even when the own property shadows the chain key: the
        // write refuses before mutation and the payload keeps its exact prototype chain.
        const store = createStore(false, threeRows());
        await store.ready();
        const keyed   = Object.create(Object.prototype, {item: {value: 99}});
        const proto   = Object.create(keyed);
        const payload = Object.create(proto, {item: {value: 3, enumerable: true}});
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);
            expect(Object.getPrototypeOf(store.payload)).toBe(proto);
            expect(store.payload.item).toBe(3);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(0);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-release', mutationDisposition: 'pre-mutation'
            })
        } finally {
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('a keyed segment over a keyless prototype refuses the write cleanly at capture', async () => {
        // The mirrored chain order: the keyed segment sits directly on the value and the keyless
        // segment below it. The keyless segment's identity is still what the JSON inverse cannot
        // carry, so the chain marks the graph unverifiable regardless of where the keyless segment
        // sits, and the write refuses before mutation with the chain untouched.
        const store = createStore(false, threeRows());
        await store.ready();
        const keyed   = Object.create(Object.create(Object.prototype), {item: {value: 99}});
        const payload = Object.create(keyed, {item: {value: 3, enumerable: true}});
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);
            expect(Object.getPrototypeOf(store.payload)).toBe(keyed);
            expect(store.payload.item).toBe(3);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(0);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-release', mutationDisposition: 'pre-mutation'
            })
        } finally {
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('a shadowed keyed chain without a keyless segment still publishes and undoes by value', async () => {
        // Control for the keyless-segment rule: a chain whose segments all carry keys stays governed by
        // the shadowing rule alone. The own data property shadows the chain key, so reads resolve
        // identically on the live payload and the restored copy, and the write publishes and undoes.
        const store = createStore(false, threeRows());
        await store.ready();
        const keyed   = Object.create(Object.prototype, {item: {value: 99}});
        const payload = Object.create(keyed, {item: {value: 3, enumerable: true}});
        store.payload = payload;
        const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
        expect(outcome.success).toBe(true);
        expect(ids(store)).toEqual([2]);
        const undone = await service.undo({}, ID);
        expect(undone.undone).toBe(true);
        expect(store.payload.item).toBe(3);
        expect(ids(store)).toEqual([1, 2, 3])
    });

    test('a projection-order hook that changes a nonenumerable key and throws routes to the tainted refusal', async () => {
        // The rollback evidence is captured before the projection-order hook runs, so the guard can
        // re-verify against the clone basis and the recorded enumerability flags, not only against the
        // JSON preflight basis. A hook that writes a nonenumerable key — invisible to the JSON basis —
        // and then throws is seen by the descriptor comparison (the cloned basis carries the pre-hook
        // value), and the write returns the tainted refusal instead of propagating the error with a
        // clean release over a changed payload.
        const store = createStore(false, threeRows());
        await store.ready();
        const payload = {visible: 3};
        Object.defineProperty(payload, 'hidden', {writable: true, value: 4});
        store.payload = payload;
        store.captureProjectionOrder = () => {
            payload.hidden = 9;
            throw new Error('projection hook stopped')
        };
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);          // returned, not thrown
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);
            expect(payload.hidden).toBe(9);               // the hook really mutated the hidden key
            expect(Object.keys(payload)).toEqual(['visible']);
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            delete store.captureProjectionOrder;
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('a projection-order hook that throws without changing the surface keeps its clean release', async () => {
        // Control for the hook guard: when both captured bases still match the live surface, the hook's
        // own error propagates into the clean path — applied: false, the hold released, the document
        // untouched — instead of being converted into a tainted refusal.
        const store = createStore(false, threeRows());
        await store.ready();
        const payload = {visible: 3};
        Object.defineProperty(payload, 'hidden', {writable: true, value: 4});
        store.payload = payload;
        store.captureProjectionOrder = () => {
            throw new Error('projection hook stopped')
        };
        let outcome;
        try {
            outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']})
        } catch (error) {
            outcome = {threw: error.message, applied: error.applied}
        }
        expect(outcome.threw).toBe('projection hook stopped');
        expect(outcome.applied).toBe(false);
        expect(payload.hidden).toBe(4);
        expect(Object.keys(payload)).toEqual(['visible']);
        expect(store.payload).toBe(payload);
        expect(ids(store)).toEqual([1, 2, 3]);
        expect(stack().committed).toHaveLength(0);
        expect(client.writeGuard.heldLocks()).toHaveLength(0);
        delete store.captureProjectionOrder
    });

    test('the pre-reservation descriptor window reads array state through descriptors only', async () => {
        // The array arm of the descriptor comparison takes the length, index presence and index values
        // from own descriptors — a get-based read (`.length`) or a has-based read (`i in value`) would
        // run payload-controlled get/has code inside the window, which claims descriptor reads only. A
        // Proxy array whose get trap records every read made while the window is active observes zero
        // reads, and the write publishes and undoes by value over the untouched backing array.
        const store = createStore(false, threeRows());
        await store.ready();
        const keys   = [], raw = [3, 4];
        const verify = service.getCaptureWindowDivergence;
        let   active = false;
        service.getCaptureWindowDivergence = function(options) {
            active = !!options.snapshot && !options.inverse;
            try {
                return verify.call(this, options)
            } finally {
                active = false
            }
        };
        const payload = new Proxy(raw, {
            get(target, key, receiver) {
                if (active) {
                    keys.push(String(key))
                }
                return Reflect.get(target, key, receiver)
            }
        });
        store.payload = payload;
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(true);
            expect(keys).toEqual([]);                     // zero get-trap reads inside the window
            expect(raw[0]).toBe(3);                       // no read mutated the backing array
            expect(ids(store)).toEqual([2]);
            const undone = await service.undo({}, ID);
            expect(undone.undone).toBe(true);
            expect(store.payload[0]).toBe(3);
            expect(store.payload[1]).toBe(4);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(keys).toEqual([])
        } finally {
            service.getCaptureWindowDivergence = verify
        }
    })

    test('a final-read update on an already-checked key publishes (declared residual boundary)', async () => {
        // Boundary pin, declared not fixed: a mutation firing at the window's final read on a key the
        // final sub-comparison already checked is undetectable by any finite pass bound. The update
        // publishes and survives the undo; the residual is documented here instead of claimed away.
        const store = createStore(false, threeRows());
        await store.ready();
        const first  = {value: 1}, last = {value: 3};
        const verify = service.getCaptureWindowDivergence;
        let   active = false, reads = 0, later = 0;
        service.getCaptureWindowDivergence = function(options) {
            active = !!options.snapshot && !options.inverse;
            try {
                return verify.call(this, options)
            } finally {
                active = false
            }
        };
        const read = () => {
            if (active && ++reads === 4) last.value = 9
        };
        const observe = () => {
            if (active && reads === 4) later++
        };
        const payload = {
            head   : new Proxy(first, {ownKeys(target) { observe(); return Reflect.ownKeys(target) }}),
            segment: new Proxy({value: 2}, {ownKeys(target) { read(); return Reflect.ownKeys(target) }}),
            last
        };
        store.payload = payload;
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(true);
            expect(ids(store)).toEqual([2]);
            expect(reads).toBe(4);
            expect(later).toBe(1);
            expect(last.value).toBe(9);                  // the final-read mutation published
            const undone = await service.undo({}, ID);
            expect(undone.undone).toBe(true);
            expect(last.value).toBe(9)                   // and survives the undo (declared residual)
        } finally {
            service.getCaptureWindowDivergence = verify
        }
    });

    test('a non-index own key added to an array inside the window publishes (declared basis boundary)', async () => {
        // Boundary pin, declared not fixed: the array basis is index-only (the clone's index-only copy),
        // so a non-index own key added during the window stands outside the compared basis and the
        // inverse cannot carry it — the undo basis is unaffected. The add publishes and the restored
        // copy never carried the key; the boundary is documented here instead of claimed away.
        const store = createStore(false, threeRows());
        await store.ready();
        const target = [2];
        const verify = service.getCaptureWindowDivergence;
        let   active = false, reads = 0;
        service.getCaptureWindowDivergence = function(options) {
            active = !!options.snapshot && !options.inverse;
            try {
                return verify.call(this, options)
            } finally {
                active = false
            }
        };
        const read = () => {
            if (active && ++reads === 1) {
                Object.defineProperty(target, 'signal', {value: 9, enumerable: true})
            }
        };
        const payload = new Proxy(target, {
            getOwnPropertyDescriptor(value, key) {
                if (key === '0') read();
                return Reflect.getOwnPropertyDescriptor(value, key)
            }
        });
        store.payload = payload;
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(true);
            expect(target.signal).toBe(9);               // the expando really was added in-window
            const undone = await service.undo({}, ID);
            expect(undone.undone).toBe(true);
            expect(target.signal).toBe(9);
            expect(store.payload.signal).toBeUndefined() // the index-only basis never carried it
        } finally {
            service.getCaptureWindowDivergence = verify
        }
    });

    test('a descriptor-window read that swaps a member prototype taints the admission', async () => {
        // The window compares own keys and flags, and the capture-time chain rule already ran, so a
        // read that re-points a walked member's prototype would leave unshadowed inherited data the
        // captured basis never carried. The capture now records each walked node's prototype identity
        // and the window re-verifies it on every visit, so the swap diverges and the write returns the
        // tainted refusal before any reservation is admitted.
        const store = createStore(false, threeRows());
        await store.ready();
        const first  = {value: 1}, chain = {signal: 9};
        const verify = service.getCaptureWindowDivergence;
        let   active = false, reads = 0;
        service.getCaptureWindowDivergence = function(options) {
            active = !!options.snapshot && !options.inverse;
            try {
                return verify.call(this, options)
            } finally {
                active = false
            }
        };
        const read = () => {
            if (active && ++reads === 1) Object.setPrototypeOf(first, chain)
        };
        const payload = {first, segment: new Proxy({value: 2}, {
            ownKeys(target) { read(); return Reflect.ownKeys(target) }
        })};
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);          // returned, not thrown
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);
            expect(first.signal).toBe(9);                 // the swap really fired inside the window
            expect(reads).toBeGreaterThanOrEqual(1);
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            service.getCaptureWindowDivergence = verify;
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('a hook that flips writability and throws keeps its clean-release shape (declared boundary)', async () => {
        // Boundary pin, declared not fixed: writability and configurability stay uncompared, so the hook
        // guard sees an unchanged basis and the hook's own error propagates into the pinned clean-release
        // path — applied: false, the hold released — over a payload whose writability did flip.
        const store = createStore(false, threeRows());
        await store.ready();
        const payload = {value: 1};
        store.payload = payload;
        store.captureProjectionOrder = () => {
            Object.defineProperty(payload, 'value', {writable: false});
            throw new Error('projection hook stopped')
        };
        let outcome;
        try {
            outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']})
        } catch (error) {
            outcome = {threw: error.message, applied: error.applied}
        }
        expect(outcome.threw).toBe('projection hook stopped');
        expect(outcome.applied).toBe(false);
        expect(Object.getOwnPropertyDescriptor(payload, 'value').writable).toBe(false);
        expect(store.payload).toBe(payload);
        expect(ids(store)).toEqual([1, 2, 3]);
        expect(stack().committed).toHaveLength(0);
        expect(client.writeGuard.heldLocks()).toHaveLength(0);
        expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
            reason: 'error-release', mutationDisposition: 'pre-mutation'
        });
        delete store.captureProjectionOrder
    });

    test('an unfrozen keyless segment over an accessor-only keyed chain refuses the write cleanly at capture', async () => {
        // The keyless-segment waiver applies only when every non-standard segment in the chain is
        // frozen, matching the pinned frozen-chain precedent below. An unfrozen keyless mix marks the
        // graph unverifiable — a segment that can still gain keys or re-point its prototype link after
        // the capture carries observable state the JSON inverse cannot carry — so the write refuses
        // before mutation and the hold releases clean.
        const store = createStore(false, threeRows());
        await store.ready();
        let   reads   = 0;
        const base    = {get value() { reads++; return 7 }};
        const segment = Object.create(base);
        const payload = Object.create(segment, {value: {value: 2, enumerable: true, configurable: true}});
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            expect(reads).toBe(0);                        // the chain accessor was never invoked
            expect(store.payload).toBe(payload);
            expect(Object.getPrototypeOf(store.payload)).toBe(segment); // the chain stands untouched
            expect(store.payload.value).toBe(2);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(0);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-release', mutationDisposition: 'pre-mutation'
            })
        } finally {
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    });

    test('a frozen keyless segment over an accessor-only keyed chain still publishes and undoes', async () => {
        // Control for the narrowed waiver: the pinned admissible shape — every non-standard segment
        // frozen, every keyed segment accessor-only and shadowed by an own data property — still
        // publishes and undoes by value, and the chain accessor is never invoked.
        const store = createStore(false, threeRows());
        await store.ready();
        let   reads   = 0;
        const base    = Object.freeze({get value() { reads++; return 7 }});
        const segment = Object.freeze(Object.create(base));
        const payload = Object.create(segment, {value: {value: 2, enumerable: true, configurable: true}});
        store.payload = payload;
        const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
        expect(outcome.success).toBe(true);
        expect(ids(store)).toEqual([2]);
        expect(reads).toBe(0);
        const undone = await service.undo({}, ID);
        expect(undone.undone).toBe(true);
        expect(store.payload.value).toBe(2);
        expect(ids(store)).toEqual([1, 2, 3]);
        expect(reads).toBe(0)
    });

    test('an ownKeys window read that writes and then throws routes to one tainted refusal', async () => {
        // Control pin on a fresh shape: an ownKeys trap that mutates and then throws inside the window
        // is contained as divergence — the write returns the tainted refusal (applied: true, one
        // 'unknown' disposition, the hold retained) instead of propagating into the pre-mutation catch
        // path, which would report a clean release over a changed document.
        const store = createStore(false, threeRows());
        await store.ready();
        const target = {value: 2};
        const verify = service.getCaptureWindowDivergence;
        let   active = false, reads = 0;
        service.getCaptureWindowDivergence = function(options) {
            active = !!options.snapshot && !options.inverse;
            try {
                return verify.call(this, options)
            } finally {
                active = false
            }
        };
        const read = () => {
            if (!active) return;
            if (++reads === 2) {
                target.value = 9;
                throw new Error('descriptor read stopped')
            }
        };
        const payload = new Proxy(target, {
            ownKeys(value) { read(); return Reflect.ownKeys(value) }
        });
        store.payload = payload;
        const start  = store.startProjectionTransaction, set = store.set, reserve = transactionService.reserve;
        let   starts = 0, sets = 0, reservations = 0, events = 0;
        store.startProjectionTransaction = function() { starts++; return start.call(this) };
        store.set = function(...args) { sets++; return set.apply(this, args) };
        transactionService.reserve = function(...args) { reservations++; return reserve.apply(this, args) };
        store.on('filter', () => { events++ });
        try {
            const outcome = write(store, {filters: [{property: 'id', value: 2}], payload: ['replacement']});
            expect(outcome.success).toBe(false);          // returned, not thrown
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(outcome.applied).toBe(true);
            expect(target.value).toBe(9);                 // the trap really mutated before throwing
            expect(reads).toBe(2);
            expect(starts).toBe(0);
            expect(sets).toBe(0);
            expect(reservations).toBe(0);
            expect(events).toBe(0);
            expect(store.payload).toBe(payload);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);
            expect((await service.undo({}, ID)).undone).toBe(false);
            expect(client.writeGuard.heldLocks()).toHaveLength(1);
            expect(client.writeGuard.leaseReceipts().at(-1)).toMatchObject({
                reason: 'error-retained', mutationDisposition: 'unknown'
            })
        } finally {
            service.getCaptureWindowDivergence = verify;
            delete store.startProjectionTransaction;
            delete store.set;
            delete transactionService.reserve
        }
    })

    test.describe('reference-restore arm — lifetime tiers', () => {
        // The grid SearchToolbar installs a SearchFilter subclass instance, so the pre-write filters value
        // is not JSON-representable as-is. The arm splits by lifetime. Pre-commit rollback window (tier 1):
        // the projection transaction restore hands back the exact live reference — the original instance is
        // still alive inside the open transaction. Archive path (tier 2): the archive never holds live
        // references — the collection destroys retired rule instances at commit, so a captured reference
        // would be dead by a later undo. The exact built-in registered SearchFilter with no live behavior
        // is archived as its registered class name plus declared data fields, and the undo re-creates a
        // fresh live instance from that descriptor. Anything carrying real behavior (text hooks, custom
        // predicates, subclasses, plain members with functions) keeps the pre-mutation refusal.
        const installSearchFilter = (store, extra={}) => {
            store.filters = [{module: SearchFilter, ownerRole: 'grid-search', property: null, value: '',
                fields: ['id', 'status'], fieldText: '', ...extra}];
            return store.filters[0]
        };

        test('a projection write over an instance-bearing current filters value is admitted', async () => {
            const store = createStore(false, threeRows());
            await store.ready();

            const installed = installSearchFilter(store),
                  log       = recordEvents(store),
                  outcome   = write(store, {filters: [{property: 'status', value: 'healthy'}]});

            expect(outcome.success).toBe(true);
            expect(ids(store)).toEqual([1, 3]);
            expect(eventNames(log)).toEqual(['filter']);
            expect(stack().committed).toHaveLength(1);
            // The replaced instance was retired at commit — the collection destroys replaced rules.
            expect(installed.isDestroyed).toBe(true);
            expect(store.filters).toHaveLength(1);
            expect(store.filters[0].className).toBe('Neo.collection.Filter')
        });

        test('the pre-commit rollback window restores the exact reference after a failed write (tier 1)', async () => {
            // autoInitRecords: true — with false the rows carry an own Symbol key (the internal id), which
            // hasUnevidencedKey marks and the data key refuses for that pre-existing reason alone.
            const store = createStore(true, threeRows());
            await store.ready();

            const installed    = installSearchFilter(store),
                  before       = ids(store),
                  set          = store.set,
                  fail         = service.failWritable,
                  dispositions = [];
            let calls = 0;

            // Arm the setter: apply, then throw — the write mutates and then fails.
            store.set = function(...args) {
                const result = set.apply(this, args);
                if (++calls === 1) throw new Error('setter applied then threw');
                return result
            };
            service.failWritable = function(...args) {
                dispositions.push(args[2]);
                return fail.apply(this, args)
            };

            try {
                let outcome;
                try {
                    outcome = write(store, {data: threeRows(), filters: [{property: 'status', value: 'healthy'}]})
                } catch (error) {
                    outcome = {threw: error.message}
                }

                expect(outcome.success ?? false).toBe(false);
                expect(dispositions).toContain('rollback-complete');
                // Identity, not a re-creation: the projection transaction restore hands back the exact instance.
                expect(store.filters[0]).toBe(installed);
                expect(installed.isDestroyed).toBeFalsy();
                expect(ids(store)).toEqual(before);
                expect(stack().committed).toHaveLength(0)
            } finally {
                service.failWritable = fail;
                delete store.set
            }
        });

        test('a plain member carrying a function keeps the pre-mutation refusal', async () => {
            // Under the lifetime split the archive never holds live references, so a payload member with
            // real behavior is outside the reconstruction arm and the write refuses exactly as before.
            const store = createStore(false, threeRows());
            await store.ready();

            const handler = () => 'original',
                  payload = {handler, label: 'original'};
            store.payload = payload;

            const outcome = write(store, {filters: [{property: 'status', value: 'healthy'}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(store.payload).toBe(payload);
            expect(store.payload.handler).toBe(handler);
            expect(store.payload.label).toBe('original');
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0)
        });

        test('the archive path reconstructs a retired built-in SearchFilter on undo (tier 2)', async () => {
            const store = createStore(false, threeRows());
            await store.ready();

            const installed = installSearchFilter(store),
                  fields    = [...installed.fields],
                  outcome   = write(store, {filters: [{property: 'status', value: 'healthy'}]});

            expect(outcome.success).toBe(true);
            // Lifetime fact: the commit destroyed the retired instance, so a captured live reference would
            // be dead here — the archive holds a reconstruction descriptor instead of a reference.
            expect(installed.isDestroyed).toBe(true);

            const undo = await service.undo({}, ID);

            expect(undo.undone).toBe(true);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(store.filters).toHaveLength(1);

            const restored = store.filters[0];
            // A fresh live instance re-created from the archived registered class name + declared data fields.
            expect(restored).toBeInstanceOf(SearchFilter);
            expect(restored).not.toBe(installed);
            expect(restored.isDestroyed).toBeFalsy();
            expect(restored.fields).toEqual(fields);
            expect(restored.value).toBe('');
            expect(restored.ownerRole).toBe('grid-search');
            // The collection re-attached its change listener to the reconstructed instance.
            expect(restored.listenerApplied).toBe(true);
            expect(stack().committed).toHaveLength(0);

            // Redo re-applies the forward write over the reconstructed instance.
            const redo = await service.redo({}, ID);
            expect(redo.redone).toBe(true);
            expect(ids(store)).toEqual([1, 3]);
            expect(store.filters).toHaveLength(1);
            expect(store.filters[0].className).toBe('Neo.collection.Filter')
        });

        test('a SearchFilter carrying a real fieldText function still refuses in both record modes', async () => {
            for (const autoInitRecords of [false, true]) {
                const store = createStore(autoInitRecords, threeRows());
                await store.ready();

                const installed = installSearchFilter(store, {fieldText: {status: () => 'healthy'}}),
                      outcome   = write(store, {filters: [{property: 'status', value: 'healthy'}]});

                expect(outcome.success).toBe(false);
                expect(outcome.reason).toMatch(/^inverse-unavailable/);
                // Pre-mutation refusal: the live-behavior instance is untouched and nothing was recorded.
                expect(store.filters[0]).toBe(installed);
                expect(installed.isDestroyed).toBeFalsy();
                expect(ids(store)).toEqual([1, 2, 3]);
                expect(stack().committed).toHaveLength(0)
            }
        });

        test('a data-loss-class member still refuses the write before mutation', async () => {
            const store = createStore(false, threeRows());
            await store.ready();

            store.payload = {keep: 1, dropped: undefined};

            const outcome = write(store, {filters: [{property: 'status', value: 'healthy'}], payload: ['replacement']});
            expect(outcome.success).toBe(false);
            expect(outcome.reason).toMatch(/^inverse-unavailable/);
            expect(store.payload.keep).toBe(1);
            expect(ids(store)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0);

            const store2 = createStore(false, threeRows());
            await store2.ready();
            store2.payload = {when: new Date(0)};

            const outcome2 = write(store2, {filters: [{property: 'status', value: 'healthy'}], payload: ['replacement']});
            expect(outcome2.success).toBe(false);
            expect(outcome2.reason).toMatch(/^inverse-unavailable/);
            expect(store2.payload.when instanceof Date).toBe(true);
            expect(ids(store2)).toEqual([1, 2, 3]);
            expect(stack().committed).toHaveLength(0)
        });
    })

    test.describe('combined data and filter writes (membership-changing replays)', () => {
        // A combined write replaces rows AND projects them, so its replay re-creates the row objects from
        // the dispatched values — per-object membership tokens cannot survive it, and the pre-dispatch
        // input check must validate the from-snapshot only. Kept distinct from the filter-only replay
        // tests above, whose row objects stay identical throughout.
        const row = id => ({id, status: id % 2 ? 'healthy' : 'queued', tie: 7, value: 7, note: 'original'});

        test('a combined data+filters write on a fresh store undoes cleanly back to the base rows', async () => {
            const store = createStore(true, [1, 2, 3, 4, 5, 6].map(row));
            await store.ready();

            const outcome = write(store, {data: [1, 2, 3, 4, 5].map(row),
                filters: [{property: 'status', value: 'healthy'}]});
            expect(outcome.success).toBe(true);
            expect(ids(store)).toEqual([1, 3, 5]);
            expect(stack().committed).toHaveLength(1);

            const undo = await service.undo({}, ID);
            expect(undo.undone).toBe(true);
            expect(ids(store)).toEqual([1, 2, 3, 4, 5, 6]); // the base six rows, order included
            expect(store.count).toBe(6);
            expect(store.filters).toHaveLength(0);
            expect(stack().committed).toHaveLength(0)
        });

        test('the combined write redoes and undoes again across the full cycle', async () => {
            const store = createStore(true, [1, 2, 3, 4, 5, 6].map(row));
            await store.ready();

            expect(write(store, {data: [1, 2, 3, 4, 5].map(row),
                filters: [{property: 'status', value: 'healthy'}]}).success).toBe(true);
            expect((await service.undo({}, ID)).undone).toBe(true);
            expect(ids(store)).toEqual([1, 2, 3, 4, 5, 6]);

            const redo = await service.redo({}, ID);
            expect(redo.redone).toBe(true);
            expect(ids(store)).toEqual([1, 3, 5]);
            expect(store.filters).toHaveLength(1);

            const undo2 = await service.undo({}, ID);
            expect(undo2.undone).toBe(true);
            expect(ids(store)).toEqual([1, 2, 3, 4, 5, 6]);
            expect(store.filters).toHaveLength(0)
        });
    })

    test.describe('reactive reader publication — validated state only', () => {
        // Euclid's reader pattern: a SEPARATE core.Base instance subscribing via observeConfig, with
        // off() + reader.destroy() in finally. Projection writes open a config-notification deferral
        // window (Neo.collection.Base#startProjectionTransaction); the writer publishes one coalesced
        // notification per changed config after validation, or discards the window on refusal.
        const armReader = (store, configName='count', onFire=null) => {
            const reader = Neo.create(core.Base),
                  seen   = [];
            let   fired = false;
            const off   = reader.observeConfig(store, configName, count => {
                if (onFire && !fired) {
                    fired = true;
                    onFire()
                }
                seen.push([count, ids(store), mirrorIds(store)])
            });
            return {reader, seen, off, wasFired: () => fired}
        };

        const fourRows = () => [1, 2, 3, 4].map(id => ({id, status: id % 2 ? 'healthy' : 'queued', tie: 7, value: 7, note: 'original'}));
        const rows     = n => Array.from({length: n}, (_, i) => ({id: i + 1, status: (i + 1) % 2 ? 'healthy' : 'queued', tie: 7, value: 7, note: 'original'}));

        test('a combined write notifies once with the validated final state and an intact mirror', async () => {
            const store = createStore(true, rows(6));
            await store.ready();
            store.sorters = [{property: 'id', direction: 'DESC'}];

            const {reader, seen, off} = armReader(store);

            try {
                const outcome = write(store, {data: rows(4).map(r => ({...r, note: 'changed'})),
                    filters: [{property: 'status', value: 'healthy'}]});

                expect(outcome.success).toBe(true);
                expect(ids(store)).toEqual([3, 1]);
                // One coalesced notification, and its first (only) sighting already shows the validated
                // final order with the full new population in the mirror — no mid-rebuild empties.
                expect(seen).toHaveLength(1);
                expect(seen[0][0]).toBe(2);
                expect(seen[0][1]).toEqual([3, 1]);
                expect(seen[0][2]).toEqual([4, 3, 2, 1])
            } finally {
                off();
                reader.destroy()
            }
        });

        test('a tied undo publishes the restored order to count subscribers and keeps the filter event control', async () => {
            const store = createStore(false, threeRows());
            await store.ready();
            store.sorters = [{property: 'id', direction: 'DESC'}];
            store.filters = [{property: 'status', value: 'healthy'}];

            expect(write(store, {filters: [{property: 'status', value: 'queued'}], sorters: []}).success).toBe(true);
            expect(ids(store)).toEqual([2]);

            const {reader, seen, off} = armReader(store),
                  events              = recordEvents(store);

            try {
                expect((await service.undo({}, ID)).undone).toBe(true);
                expect(ids(store)).toEqual([3, 1]);

                // Every sighting equals the validated final order; the ordinary filter event still fires.
                expect(seen.length).toBeGreaterThan(0);
                for (const [, rowIds] of seen) {
                    expect(rowIds).toEqual([3, 1])
                }
                expect(eventNames(events)).toContain('filter')
            } finally {
                off();
                reader.destroy()
            }
        });

        test('a post-mutation budget refusal notifies no reactive reader', async () => {
            const store = createStore(false, threeRows());
            await store.ready();

            // Measure the op payload sizes with a generous limit, then set the limit inside the band
            // where forward/reverse fit but the adopted endpoint does not: the reservation passes and
            // the revalidation after the set refuses.
            const probe = write(store, {filters: [{property: 'status', value: 'healthy'}]});
            expect(probe.success).toBe(true);

            const op    = transactionService.stackOf({id: ID}).committed[0].ops[0],
                  bytes = s => TransactionService.utf8Bytes(s),
                  band  = Math.max(bytes(JSON.stringify(op.forward)), bytes(JSON.stringify(op.reverse)));

            expect((await service.undo({}, ID)).undone).toBe(true);

            const store2 = createStore(false, threeRows());
            await store2.ready();

            transactionService.maxOpPayloadBytes = band;

            const {reader, seen, off} = armReader(store2);

            try {
                const outcome = write(store2, {filters: [{property: 'status', value: 'healthy'}]});

                expect(outcome.success).toBe(false);
                expect(outcome.reason).toMatch(/^inverse-over-budget/);
                expect(seen).toHaveLength(0);                       // no notification despite the refusal
                expect(ids(store2)).toEqual([1, 2, 3]);             // rolled back cleanly
                expect(stack().committed).toHaveLength(0)
            } finally {
                transactionService.maxOpPayloadBytes = 65536;
                off();
                reader.destroy()
            }
        });

        test('a pre-mutation refusal still notifies no reader', async () => {
            const store = createStore(false, threeRows());
            await store.ready();

            transactionService.maxOpPayloadBytes = 20;              // forward/reverse alone exceed it

            const {reader, seen, off} = armReader(store);

            try {
                const outcome = write(store, {filters: [{property: 'status', value: 'healthy'}]});

                expect(outcome.success).toBe(false);
                expect(seen).toHaveLength(0);
                expect(ids(store)).toEqual([1, 2, 3])
            } finally {
                transactionService.maxOpPayloadBytes = 65536;
                off();
                reader.destroy()
            }
        });

        test('a competing one-shot count reader keeps its choice without success or history', async () => {
            const store = createStore(true, fourRows());
            await store.ready();

            // One-shot reader: the first count change sets the queued filter (visible [2,4]).
            const {reader, off, wasFired} = armReader(store, 'count', () => {
                store.filters = [{property: 'status', value: 'queued'}]
            });

            try {
                const outcome = write(store, {filters: [{property: 'status', value: 'healthy'}]});

                expect(wasFired()).toBe(true);
                expect(outcome.success).toBe(false);               // no success claimed over the reader
                expect(outcome.applied).toBe(true);                 // honestly: the mutation is live
                expect(ids(store)).toEqual([2, 4]);                 // the reader's choice is preserved
                expect(stack().committed).toHaveLength(0);         // no history consumed
            } finally {
                off();
                reader.destroy()
            }
        });

        test('a competing reader armed before Undo keeps its choice and the cursor', async () => {
            const store = createStore(true, fourRows());
            await store.ready();

            expect(write(store, {filters: [{property: 'status', value: 'healthy'}]}).success).toBe(true);
            expect(ids(store)).toEqual([1, 3]);

            const {reader, off, wasFired} = armReader(store, 'count', () => {
                store.filters = [{property: 'status', value: 'queued'}]
            });

            try {
                const undo = await service.undo({}, ID);

                expect(wasFired()).toBe(true);
                expect(undo.undone).toBe(false);                    // refused, not acknowledged
                expect(undo.applied).toBe(true);
                expect(ids(store)).toEqual([2, 4]);                 // the refusal did not roll the reader back
                expect(stack().committed).toHaveLength(1);         // cursor and history unmoved
                expect(stack().redo).toHaveLength(0);
                expect((await service.redo({}, ID)).redone).toBe(false)
            } finally {
                off();
                reader.destroy()
            }
        });

        test('a competing filters subscriber behaves the same', async () => {
            const store = createStore(true, fourRows());
            await store.ready();

            expect(write(store, {filters: [{property: 'status', value: 'healthy'}]}).success).toBe(true);

            const {reader, off, wasFired} = armReader(store, 'filters', () => {
                store.filters = [{property: 'status', value: 'queued'}]
            });

            try {
                const undo = await service.undo({}, ID);

                expect(wasFired()).toBe(true);
                expect(undo.undone).toBe(false);
                expect(ids(store)).toEqual([2, 4]);
                expect(stack().committed).toHaveLength(1)
            } finally {
                off();
                reader.destroy()
            }
        });

        test('an ordinary successful write still notifies once with the final value and fires the filter event', async () => {
            const store = createStore(false, threeRows());
            await store.ready();

            const {reader, seen, off} = armReader(store),
                  events              = recordEvents(store);

            try {
                expect(write(store, {filters: [{property: 'status', value: 'healthy'}]}).success).toBe(true);

                expect(seen).toHaveLength(1);                       // one coalesced notification
                expect(seen[0][0]).toBe(2);
                expect(seen[0][1]).toEqual([1, 3]);
                expect(eventNames(events)).toEqual(['filter']);     // the ordinary control still fires
                expect(stack().committed).toHaveLength(1)
            } finally {
                off();
                reader.destroy()
            }
        });
    })
})
