/**
 * @file test/playwright/unit/data/StoreLocalHydration.spec.mjs
 * @summary Covers cold-restart offline hydration and history recovery on `Neo.data.Store` via
 * `Neo.data.StoreOffline`: single `Store#load()` lifecycle, event ordering, `seq`-ordered journal
 * replay (including inverted undo and Turbo Mode Date revival), post-replay filter and sorter
 * reapplication, atomic entry skipping, same-recovery `StoreHistory` guards, graceful degradation
 * on local DB errors, and `[mergeFrom]` `offlineJournalConfig` ownership and teardown.
 */

import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'StoreLocalHydrationTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Model          from '../../../../src/data/Model.mjs';
import OfflineJournal from '../../../../src/data/OfflineJournal.mjs';
import Pipeline       from '../../../../src/data/Pipeline.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import Store          from '../../../../src/data/Store.mjs';
import StoreHistory   from '../../../../src/data/StoreHistory.mjs';

/**
 * @summary Creates an in-memory multi-store IndexedDB-compatible connection (`records`, `journal`, `meta`).
 * @param {Object} [options={}]
 * @returns {Object}
 */
function createMemoryConnection(options={}) {
    const stores = new Map([
        ['records', new Map()],
        ['journal', new Map()],
        ['meta',    new Map()]
    ]);
    const keyPaths = {journal: 'seq', meta: 'id', records: 'id'};
    const stats    = {deleteCalls: [], readCalls: [], updateCalls: []};

    if (Array.isArray(options.initialRecords)) {
        for (const rec of options.initialRecords) {
            stores.get('records').set(rec.id, structuredClone(rec))
        }
    }

    const getStore = storeName => {
        if (!stores.has(storeName)) {
            const err = new Error(`Object store "${storeName}" not found`);
            err.code = 'NEO_INDEXEDDB_STORE_NOT_FOUND';
            throw err
        }

        return stores.get(storeName)
    };

    return {
        dbName     : options.dbName ?? null,
        isDestroyed: false,
        stats,
        stores,
        async clear({storeName='records'}={}) {
            getStore(storeName).clear();
            return {cleared: true}
        },
        async delete({all=false, key, keys, storeName='records'}={}) {
            stats.deleteCalls.push({all, key, keys, storeName});
            const map = getStore(storeName);

            if (all) {
                map.clear();
                return {cleared: true}
            }

            const targetKeys = Array.isArray(keys) ? keys : key !== undefined ? [key] : [];
            targetKeys.forEach(k => map.delete(k));
            return {count: targetKeys.length, keys: targetKeys}
        },
        destroy() {
            this.isDestroyed = true
        },
        async read({key, keys, storeName='records'}={}) {
            stats.readCalls.push({key, keys, storeName});

            if (options.failRead) {
                const err = options.failRead({key, keys, stats, storeName});
                if (err) throw err
            }

            const map = getStore(storeName);

            if (key !== undefined) {
                const value = map.get(key);
                const rows  = value !== undefined ? [structuredClone(value)] : [];
                return {data: rows, totalCount: rows.length}
            }

            if (Array.isArray(keys)) {
                const rows = keys.map(k => map.get(k)).filter(v => v !== undefined).map(v => structuredClone(v));
                return {data: rows, totalCount: rows.length}
            }

            const rows = [...map.values()].map(v => structuredClone(v));
            const res  = {data: rows, totalCount: rows.length};

            if (storeName === 'records' && options.responseRecoveryId) {
                res.recoveryId = options.responseRecoveryId
            }

            return res
        },
        async update({record, records, storeName='records'}={}) {
            const list = Array.isArray(records) ? records : record !== undefined ? [record] : [];
            stats.updateCalls.push({count: list.length, storeName});

            const map     = getStore(storeName),
                  keyPath = keyPaths[storeName] || 'id',
                  written = [];

            for (const item of list) {
                const copy = structuredClone(item);
                const k    = copy[keyPath];
                map.set(k, copy);
                written.push(k)
            }

            return {count: list.length, data: list, keys: written}
        }
    }
}

/**
 * @summary Creates a readable Pipeline backed by an in-memory connection.
 * @param {Object} connection
 * @param {Object} [extra={}]
 * @returns {Neo.data.Pipeline}
 */
function createReadPipeline(connection, extra={}) {
    return Neo.create(Pipeline, {
        async read(params) {
            if (extra.readOverride) {
                return extra.readOverride(params)
            }

            return connection.read({storeName: 'records'})
        },
        ...extra,
        connection: null
    })
}

test.describe('Neo.data.Store cold-restart offline hydration & history recovery', () => {
    let owned;

    test.beforeEach(() => {
        owned = []
    });

    test.afterEach(() => {
        owned.reverse().forEach(item => !item.isDestroyed && item.destroy())
    });

    const baseModel = () => ({
        module: Model,
        fields: [
            {name: 'id',        type: 'Integer'},
            {name: 'name',      type: 'String'},
            {name: 'score',     type: 'Integer'},
            {name: 'updatedAt', type: 'Date'},
            {name: 'meta',      type: 'Object'},
            {
                name     : 'label',
                type     : 'String',
                depends  : ['name', 'score'],
                calculate: data => `${data.name}:${data.score}`
            }
        ]
    });

    const seedRecords = () => [
        {id: 1, meta: {tag: 'a'}, name: 'Alpha', score: 10, updatedAt: '2026-01-01T00:00:00.000Z'},
        {id: 2, meta: {tag: 'b'}, name: 'Beta',  score: 20, updatedAt: '2026-01-02T00:00:00.000Z'},
        {id: 3, meta: {tag: 'c'}, name: 'Gamma', score: 30, updatedAt: '2026-01-03T00:00:00.000Z'}
    ];

    /**
     * @summary Runs a session-1 write sequence (edit, batch, inverted undo) and tears down the session-1 store/journal.
     */
    async function seedColdRestartSession({
        autoInitRecords=true,
        dbName='cold-restart-db',
        recoveryId='lineage-alpha',
        undoLast=true,
        withHistory=true
    }={}) {
        const connection = createMemoryConnection({dbName, initialRecords: seedRecords()});
        const store1     = Neo.create(Store, {
            autoInitRecords,
            data   : seedRecords(),
            history: withHistory ? {module: StoreHistory} : null,
            model  : baseModel()
        });
        const journal1 = Neo.create(OfflineJournal, {
            connection,
            history: withHistory ? store1.history : null,
            recoveryId,
            store  : store1
        });

        // 1. Single edit (including Date field)
        store1.updateRows([{
            key   : 1,
            values: {name: 'Alpha-1', score: 45, updatedAt: new Date('2026-06-15T12:00:00.000Z')}
        }]);

        // 2. Multi-row batch edit
        store1.updateRows([
            {key: 1, values: {meta: {tag: 'a2'}, score: 50}},
            {key: 2, values: {name: 'Beta-1', score: 5}}
        ]);

        // 3. Optional Undo of batch -> leaves mid-stack cursor === 0 and persists inverted undo entry (seq 3)
        if (withHistory && undoLast) {
            expect(store1.history.undo()).toEqual({status: 'committed'})
        }

        await journal1.flush();

        journal1.destroy();
        store1.destroy();

        return {connection}
    }

    for (const autoInitRecords of [true, false]) {
        test(`single Store#load() cold-restart replay, event ordering, and mid-stack StoreHistory recovery (autoInitRecords=${autoInitRecords})`, async () => {
            const {connection} = await seedColdRestartSession({autoInitRecords});
            const pipeline     = createReadPipeline(connection);
            pipeline._connection = connection;

            const journal = Neo.create(OfflineJournal, {connection});
            const store   = Neo.create(Store, {
                autoInitRecords,
                history       : {module: StoreHistory},
                model         : baseModel(),
                offlineJournal: journal,
                pipeline
            });
            owned.push(store, journal, pipeline);

            const timeline     = [];
            const recordEvents = [];
            let   hydrateEvent = null;
            let   loadEvent    = null;

            store.on('rowsChange', e => recordEvents.push(e.origin));
            store.on('localHydrate', e => {
                hydrateEvent = e;
                timeline.push({
                    canRedo      : store.history.canRedo,
                    canUndo      : store.history.canUndo,
                    cursor       : store.history.cursor,
                    event        : 'localHydrate',
                    isLoaded     : store.isLoaded,
                    isLoading    : store.isLoading,
                    isLoadPending: store.isLoadPending,
                    row1Name     : store.getRow(1).name,
                    row1Score    : store.getRow(1).score
                })
            });
            store.on('load', e => {
                loadEvent = e;
                timeline.push({
                    event        : 'load',
                    isLoaded     : store.isLoaded,
                    isLoading    : store.isLoading,
                    isLoadPending: store.isLoadPending,
                    localHydrate : e.localHydrate,
                    row1Name     : store.getRow(1).name,
                    row1Score    : store.getRow(1).score
                })
            });

            const returnedItems = await store.load();

            // Strict ordering: localHydrate fires BEFORE load, both while isLoadPending is true
            expect(timeline.map(t => t.event)).toEqual(['localHydrate', 'load']);
            expect(timeline[0]).toMatchObject({
                canRedo      : true,
                canUndo      : true,
                cursor       : 0,
                isLoaded     : false,
                isLoading    : true,
                isLoadPending: true,
                row1Name     : 'Alpha-1',
                row1Score    : 45
            });
            expect(timeline[1]).toMatchObject({
                isLoaded     : true,
                isLoading    : false,
                isLoadPending: true,
                row1Name     : 'Alpha-1',
                row1Score    : 45
            });
            expect(store.isLoadPending).toBe(false);
            expect(store.isLoaded).toBe(true);
            expect(store.isLoading).toBe(false);
            expect(store.totalCount).toBe(3);
            expect(returnedItems).toHaveLength(3);

            // Exact localHydrate summary shape on both events
            expect(hydrateEvent).toMatchObject({
                historyAttached: true,
                historyDepth   : 2,
                recordCount    : 3,
                replayedOps    : 3,
                skippedOps     : []
            });
            expect(typeof hydrateEvent.durationMs).toBe('number');
            expect(hydrateEvent.durationMs).toBeGreaterThanOrEqual(0);
            expect(hydrateEvent).toMatchObject(loadEvent.localHydrate);

            // Every replayed rowsChange carried origin 'hydrate' and produced ZERO duplicate journal entries
            expect(recordEvents).toEqual(['hydrate', 'hydrate', 'hydrate']);
            await journal.flush();
            expect((await journal.getPendingEntries()).map(e => e.seq)).toEqual([1, 2, 3]);

            // Turbo Mode rows stayed raw and Date field revived to Date instance
            if (!autoInitRecords) {
                expect(RecordFactory.isRecord(store.getRow(1))).toBe(false);
                expect(store.getRow(1).updatedAt).toBeInstanceOf(Date);
                expect(store.getRow(1).updatedAt.toISOString()).toBe('2026-06-15T12:00:00.000Z')
            } else {
                expect(store.get(1).updatedAt).toBeInstanceOf(Date);
                expect(store.get(1).updatedAt.toISOString()).toBe('2026-06-15T12:00:00.000Z')
            }

            // Live Undo & Redo work immediately after cold-restart hydration and continue monotonic seq + lineage
            expect(store.history.redo()).toEqual({status: 'committed'});
            expect(store.getRow(1).score).toBe(50);
            expect(store.getRow(2).name).toBe('Beta-1');
            expect(store.getRow(2).score).toBe(5);

            expect(store.history.undo()).toEqual({status: 'committed'});
            expect(store.history.undo()).toEqual({status: 'committed'});
            expect(store.getRow(1).name).toBe('Alpha');
            expect(store.getRow(1).score).toBe(10);
            expect(store.history.canUndo).toBe(false);
            expect(store.history.canRedo).toBe(true);

            await journal.flush();
            expect((await journal.getPendingEntries()).map(e => e.seq)).toEqual([1, 2, 3, 4, 5, 6]);
            expect((await journal.loadRecoveryMeta()).recoveryId).toBe('lineage-alpha')
        })
    }

    test('reapplies active local filters and sorters after journal replay before localHydrate and load fire', async () => {
        // Seed session WITHOUT undoing batch so row 1 score: 10 -> 50 (becomes visible!) and row 2 score: 20 -> 5 (hidden!)
        const {connection} = await seedColdRestartSession({autoInitRecords: false, undoLast: false});
        const pipeline     = createReadPipeline(connection);
        pipeline._connection = connection;

        const store = Neo.create(Store, {
            autoInitRecords: false,
            filters        : [{operator: '>=', property: 'score', value: 20}],
            history        : {module: StoreHistory},
            model          : baseModel(),
            offlineJournal : {connection},
            pipeline,
            sorters        : [{direction: 'DESC', property: 'score'}]
        });
        owned.push(store, pipeline);

        const events = [];
        let   hydrateIds, loadIds, loadTotal, hydrateSummary;

        store.on('filter', () => events.push('filter'));
        store.on('sort',   () => events.push('sort'));
        store.on('localHydrate', e => {
            events.push('localHydrate');
            hydrateSummary = e;
            hydrateIds     = store.items.map(r => r.id)
        });
        store.on('load', e => {
            events.push('load');
            loadIds   = e.items.map(r => r.id);
            loadTotal = e.total
        });

        await store.load();

        // Zero premature filter/sort/load events during replay
        expect(events).toEqual(['localHydrate', 'load']);

        // Visible items: row 1 (score 50) entered & sorted first, row 3 (score 30) second, row 2 (score 5) filtered out!
        expect(hydrateIds).toEqual([1, 3]);
        expect(loadIds).toEqual([1, 3]);
        expect(hydrateSummary).toMatchObject({
            historyAttached: true,
            historyDepth   : 2,
            recordCount    : 2,
            replayedOps    : 2,
            skippedOps     : []
        });
        // totalCount reflects full population (allItems.count === 3)
        expect(loadTotal).toBe(3);
        expect(store.totalCount).toBe(3);
        expect(store.count).toBe(2);

        // Sorter-only store (no filters) also sorts silently before localHydrate & load
        const {connection: connSort} = await seedColdRestartSession({autoInitRecords: true, undoLast: false});
        const pipeSort               = createReadPipeline(connSort);
        pipeSort._connection         = connSort;

        const sortStore = Neo.create(Store, {
            model         : baseModel(),
            offlineJournal: {connection: connSort},
            pipeline      : pipeSort,
            sorters       : [{direction: 'DESC', property: 'score'}]
        });
        owned.push(sortStore, pipeSort);

        const sortEvents = [];
        let   sortedIds;

        sortStore.on('sort', () => sortEvents.push('sort'));
        sortStore.on('localHydrate', () => sortEvents.push('localHydrate'));
        sortStore.on('load', e => {
            sortEvents.push('load');
            sortedIds = e.items.map(r => r.id)
        });

        await sortStore.load();

        expect(sortEvents).toEqual(['localHydrate', 'load']);
        // Scores after replay: id 1 -> 50, id 3 -> 30, id 2 -> 5
        expect(sortedIds).toEqual([1, 3, 2]);

        // autoSort: false honors opt-out and does not re-sort
        const noAutoSortPipe  = createReadPipeline(connSort);
        const noAutoSortStore = Neo.create(Store, {
            autoSort      : false,
            model         : baseModel(),
            offlineJournal: {connection: connSort},
            pipeline      : noAutoSortPipe,
            sorters       : [{direction: 'DESC', property: 'score'}]
        });
        owned.push(noAutoSortStore, noAutoSortPipe);

        await noAutoSortStore.load();
        expect(noAutoSortStore.items.map(r => r.id)).toEqual([1, 2, 3])
    });

    test('atomically skips entries with missing keys, baseline mismatches, or non-writable fields and reports skippedOps', async () => {
        const connection = createMemoryConnection({dbName: 'skip-db', initialRecords: seedRecords()});
        const pipeline   = createReadPipeline(connection);
        pipeline._connection = connection;

        // Seed 4 entries out-of-order to also prove ascending seq sorting
        await connection.update({
            records: [
                // seq 4: valid edit on row 3 (MUST apply!)
                {
                    action         : 'append',
                    historyCursor  : 3,
                    historySequence: 4,
                    opId           : 'op-4',
                    origin         : 'local',
                    records        : [{after: {name: 'Gamma-Replayed'}, before: {name: 'Gamma'}, key: 3}],
                    seq            : 4,
                    state          : 'pending',
                    ts             : 4
                },
                // seq 1: multi-record entry where record 1 is valid and record 2 has missing key -> ZERO partial mutation on row 1!
                {
                    action         : 'append',
                    historyCursor  : 0,
                    historySequence: 1,
                    opId           : 'op-1',
                    origin         : 'local',
                    records        : [
                        {after: {name: 'Should-Not-Write'}, before: {name: 'Alpha'}, key: 1},
                        {after: {name: 'Ghost'},            before: {name: 'None'},  key: 999}
                    ],
                    seq  : 1,
                    state: 'pending',
                    ts   : 1
                },
                // seq 2: multi-record entry where record 1 is valid and record 2 has wrong before baseline -> ZERO partial mutation on row 1!
                {
                    action         : 'append',
                    historyCursor  : 1,
                    historySequence: 2,
                    opId           : 'op-2',
                    origin         : 'local',
                    records        : [
                        {after: {score: 999},   before: {score: 10},       key: 1},
                        {after: {name: 'Next'}, before: {name: 'Stale'},   key: 2}
                    ],
                    seq  : 2,
                    state: 'pending',
                    ts   : 2
                },
                // seq 3: calculated field write -> rejected atomically as baseline-mismatch
                {
                    action         : 'append',
                    historyCursor  : 2,
                    historySequence: 3,
                    opId           : 'op-3',
                    origin         : 'local',
                    records        : [
                        {after: {label: 'Forged'}, before: {label: 'Alpha:10'}, key: 1}
                    ],
                    seq  : 3,
                    state: 'pending',
                    ts   : 3
                }
            ],
            storeName: 'journal'
        });

        const store = Neo.create(Store, {
            history       : {module: StoreHistory},
            model         : baseModel(),
            offlineJournal: {connection},
            pipeline
        });
        owned.push(store, pipeline);

        let hydrateEvent = null;
        store.on('localHydrate', e => {hydrateEvent = e});

        await store.load();

        // Row 1 and Row 2 were completely untouched (atomic skip); Row 3 replayed cleanly
        expect(store.get(1).name).toBe('Alpha');
        expect(store.get(1).score).toBe(10);
        expect(store.get(2).name).toBe('Beta');
        expect(store.get(3).name).toBe('Gamma-Replayed');

        expect(hydrateEvent).toMatchObject({
            historyAttached: false,
            historyDepth   : 0,
            recordCount    : 3,
            replayedOps    : 1,
            skippedOps     : [
                {key: 999, opId: 'op-1', reason: 'missing-key',       seq: 1},
                {key: 2,   opId: 'op-2', reason: 'baseline-mismatch', seq: 2},
                {key: 1,   opId: 'op-3', reason: 'baseline-mismatch', seq: 3}
            ]
        })
    });

    test('same-recovery guard refuses StoreHistory attachment on every lineage, staleness, sequence, and endpoint mismatch', async () => {
        const makeFreshStore = ({
            dbName='same-db',
            journalConnection,
            journalRecoveryId=null,
            pipelineConnection,
            responseRecoveryId=null
        }) => {
            const pipe = createReadPipeline(pipelineConnection, {
                readOverride: async () => {
                    const res = await pipelineConnection.read({storeName: 'records'});
                    if (responseRecoveryId) res.recoveryId = responseRecoveryId;
                    return res
                }
            });
            pipe._connection = pipelineConnection;

            const journal = Neo.create(OfflineJournal, {
                connection: journalConnection,
                ...(journalRecoveryId ? {recoveryId: journalRecoveryId} : {})
            });
            const store = Neo.create(Store, {
                history       : {module: StoreHistory},
                model         : baseModel(),
                offlineJournal: journal,
                pipeline      : pipe
            });
            owned.push(store, journal, pipe);
            return {journal, store}
        };

        // Case 1: Different dbName between pipeline.connection and offlineJournal.connection even with IDENTICAL scalar rows!
        {
            const {connection: journalConn} = await seedColdRestartSession({dbName: 'db-B', recoveryId: 'rec-B'});
            const pipelineConn              = createMemoryConnection({dbName: 'db-A', initialRecords: seedRecords()});
            const {store}                   = makeFreshStore({journalConnection: journalConn, pipelineConnection: pipelineConn});

            let hydrateEvent = null;
            store.on('localHydrate', e => {hydrateEvent = e});
            await store.load();

            // Rows replayed cleanly, but history MUST be refused because dbName differs
            expect(store.get(1).name).toBe('Alpha-1');
            expect(hydrateEvent.historyAttached).toBe(false);
            expect(hydrateEvent.historyDepth).toBe(0);
            expect(store.history.canUndo).toBe(false);
            expect(store.history.cursor).toBe(-1)
        }

        // Case 2: Mismatched response.recoveryId even with identical scalar rows and same dbName
        {
            const {connection: conn} = await seedColdRestartSession({dbName: 'same-db', recoveryId: 'rec-journal'});
            const {store}            = makeFreshStore({
                journalConnection : conn,
                pipelineConnection: conn,
                responseRecoveryId: 'rec-other'
            });

            let hydrateEvent = null;
            store.on('localHydrate', e => {hydrateEvent = e});
            await store.load();

            expect(hydrateEvent.historyAttached).toBe(false);
            expect(store.history.cursor).toBe(-1)
        }

        // Case 3: Distinct pipeline.connection carrying a different meta.recoveryId (even when dbName is null!)
        {
            const {connection: journalConn} = await seedColdRestartSession({dbName: null, recoveryId: 'rec-journal'});
            const pipelineConn              = createMemoryConnection({dbName: null, initialRecords: seedRecords()});
            await pipelineConn.update({
                record   : {id: 'journalHead', journalHeadSeq: 1, recoveryId: 'rec-pipeline', updatedAt: Date.now()},
                storeName: 'meta'
            });

            const {store} = makeFreshStore({journalConnection: journalConn, pipelineConnection: pipelineConn});

            let hydrateEvent = null;
            store.on('localHydrate', e => {hydrateEvent = e});
            await store.load();

            expect(hydrateEvent.historyAttached).toBe(false);
            expect(store.history.cursor).toBe(-1)
        }

        // Case 4: Explicit recoveryId configured on offlineJournal differs from persisted meta.recoveryId
        {
            const {connection: conn} = await seedColdRestartSession({dbName: 'same-db', recoveryId: 'rec-persisted'});
            const {store}            = makeFreshStore({
                journalConnection : conn,
                journalRecoveryId : 'rec-expected-other',
                pipelineConnection: conn
            });

            let hydrateEvent = null;
            store.on('localHydrate', e => {hydrateEvent = e});
            await store.load();

            expect(hydrateEvent.historyAttached).toBe(false);
            expect(store.history.cursor).toBe(-1)
        }

        // Case 5: Stale snapshot (snapshotHeadSeq < journalHeadSeq)
        {
            const {connection: conn} = await seedColdRestartSession({dbName: 'same-db', recoveryId: 'rec-stale'});
            const snapRec            = (await conn.read({key: 'historySnapshot', storeName: 'meta'})).data[0];
            await conn.update({
                record   : {...snapRec, journalHeadSeq: 1, snapshotHeadSeq: 1},
                storeName: 'meta'
            });

            const {store}      = makeFreshStore({journalConnection: conn, pipelineConnection: conn});
            let   hydrateEvent = null;
            store.on('localHydrate', e => {hydrateEvent = e});
            await store.load();

            expect(hydrateEvent.historyAttached).toBe(false);
            expect(store.history.cursor).toBe(-1)
        }

        // Case 6: Skipped ops present -> refuses history attachment even if snapshot otherwise looks valid
        {
            const {connection: conn} = await seedColdRestartSession({dbName: 'same-db', recoveryId: 'rec-skip'});
            // Mutate entry 3 to reference missing key -> entry 3 skips -> skippedOps.length === 1
            const e3 = (await conn.read({key: 3, storeName: 'journal'})).data[0];
            await conn.update({
                record   : {...e3, records: [{after: {name: 'X'}, before: {name: 'Y'}, key: 999}]},
                storeName: 'journal'
            });

            const {store}      = makeFreshStore({journalConnection: conn, pipelineConnection: conn});
            let   hydrateEvent = null;
            store.on('localHydrate', e => {hydrateEvent = e});
            await store.load();

            expect(hydrateEvent.skippedOps).toHaveLength(1);
            expect(hydrateEvent.historyAttached).toBe(false);
            expect(store.history.cursor).toBe(-1)
        }

        // Case 7: Sequence / cursor mismatch & active endpoint mismatch via direct rehydrateHistory guard
        {
            const {connection: conn} = await seedColdRestartSession({dbName: 'same-db', recoveryId: 'rec-direct'});
            const {journal, store}   = makeFreshStore({journalConnection: conn, pipelineConnection: conn});
            await store.load();
            expect(store.history.cursor).toBe(0);

            const snap = await journal.loadHistorySnapshot();
            const meta = await journal.loadRecoveryMeta();

            // Fresh store with same data to test direct rehydrateHistory refusals
            const probeStore = Neo.create(Store, {
                data   : store.items.map(r => ({id: r.id, meta: {...r.meta}, name: r.name, score: r.score, updatedAt: r.updatedAt})),
                history: {module: StoreHistory},
                model  : baseModel()
            });
            owned.push(probeStore);

            // Wrong meta.historySequence
            expect(probeStore.rehydrateHistory({
                recoveryContext: {entries: [], meta: {...meta, historySequence: 999}, skippedOps: []},
                snapshot       : snap
            })).toEqual({historyAttached: false, historyDepth: 0});

            // Wrong meta.historyCursor
            expect(probeStore.rehydrateHistory({
                recoveryContext: {entries: [], meta: {...meta, historyCursor: 1}, skippedOps: []},
                snapshot       : snap
            })).toEqual({historyAttached: false, historyDepth: 0});

            // Active cursor after-endpoint mismatch (row 1 name mutated away from snapshot)
            probeStore.runWithWriteOrigin('sync', () => {probeStore.get(1).name = 'Diverged'});
            expect(probeStore.rehydrateHistory({
                recoveryContext: {entries: [], meta, skippedOps: []},
                snapshot       : snap
            })).toEqual({historyAttached: false, historyDepth: 0});

            // Restore row 1, diverge redo before-endpoint (row 2 name mutated)
            probeStore.runWithWriteOrigin('sync', () => {
                probeStore.get(1).name = 'Alpha-1';
                probeStore.get(2).name = 'Diverged-Beta'
            });
            expect(probeStore.rehydrateHistory({
                recoveryContext: {entries: [], meta, skippedOps: []},
                snapshot       : snap
            })).toEqual({historyAttached: false, historyDepth: 0});
            expect(probeStore.history.cursor).toBe(-1)
        }
    });

    test('degrades cleanly on corrupt/missing local DB and journal storage errors while preserving ordinary Store rejection', async () => {
        // 1. Store WITH offlineJournal: pipeline.read() throws -> emits localHydrateError + localHydrate + load, never hangs
        const dbError = new Error('IndexedDB corrupt');
        dbError.code  = 'NEO_INDEXEDDB_OPEN_FAILED';

        const failingConn = createMemoryConnection({failRead: () => dbError});
        const failingPipe = createReadPipeline(failingConn);
        const store       = Neo.create(Store, {
            history       : {module: StoreHistory},
            model         : baseModel(),
            offlineJournal: {connection: failingConn},
            pipeline      : failingPipe
        });
        owned.push(store, failingPipe);

        const errors       = [];
        let   hydrateEvent = null;
        let   loadEvent    = null;

        store.on('localHydrateError', e => errors.push(e));
        store.on('localHydrate',      e => {hydrateEvent = e});
        store.on('load',              e => {loadEvent = e});

        const result = await store.load();

        expect(result).toEqual([]);
        expect(store.isLoaded).toBe(true);
        expect(store.isLoading).toBe(false);
        expect(store.isLoadPending).toBe(false);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({error: dbError, operation: 'load'});
        expect(hydrateEvent).toMatchObject({
            historyAttached: false,
            historyDepth   : 0,
            recordCount    : 0,
            replayedOps    : 0,
            skippedOps     : []
        });
        expect(hydrateEvent).toMatchObject(loadEvent.localHydrate);

        // 2. Store WITH offlineJournal: pipeline.read() returns null (Data-worker exhausted retries) -> degrades cleanly
        const nullPipe  = createReadPipeline(createMemoryConnection(), {readOverride: async () => null});
        const nullStore = Neo.create(Store, {
            model         : baseModel(),
            offlineJournal: {connection: createMemoryConnection()},
            pipeline      : nullPipe
        });
        owned.push(nullStore, nullPipe);

        const nullErrors = [];
        nullStore.on('localHydrateError', e => nullErrors.push(e));

        expect(await nullStore.load()).toEqual([]);
        expect(nullStore.isLoaded).toBe(true);
        expect(nullStore.isLoadPending).toBe(false);
        expect(nullErrors).toHaveLength(1);
        expect(nullErrors[0].operation).toBe('load');

        // 3. Journal read failure (getPendingEntries / loadRecoveryMeta) still loads base snapshot and emits localHydrateError
        const baseConn = createMemoryConnection({initialRecords: seedRecords()});
        const basePipe = createReadPipeline(baseConn);
        const brokenJ  = {
            async getPendingEntries() {throw new Error('journal read boom')},
            async loadHistorySnapshot() {return null},
            async loadRecoveryMeta() {throw new Error('meta read boom')}
        };
        const degradedStore = Neo.create(Store, {
            model         : baseModel(),
            offlineJournal: brokenJ,
            pipeline      : basePipe
        });
        owned.push(degradedStore, basePipe);

        const jErrors = [];
        const logSpy  = Neo.logError;
        const logged  = [];

        Neo.logError = err => logged.push(err);
        degradedStore.on('localHydrateError', e => jErrors.push(e.operation));
        degradedStore.on('localHydrate', () => {throw new Error('listener boom')});

        try {
            const loaded = await degradedStore.load();
            expect(loaded).toHaveLength(3)
        } finally {
            Neo.logError = logSpy
        }

        expect(jErrors).toEqual(['getPendingEntries', 'loadRecoveryMeta']);
        expect(logged).toHaveLength(1);
        expect(logged[0].message).toBe('listener boom');
        expect(degradedStore.isLoaded).toBe(true);
        expect(degradedStore.isLoadPending).toBe(false);

        // 4. Ordinary Store WITHOUT offlineJournal: pipeline.read() failure MUST still reject!
        const plainPipe  = createReadPipeline(createMemoryConnection({failRead: () => dbError}));
        const plainStore = Neo.create(Store, {
            model   : baseModel(),
            pipeline: plainPipe
        });
        owned.push(plainStore, plainPipe);

        await expect(plainStore.load()).rejects.toThrow('IndexedDB corrupt');
        expect(plainStore.isLoading).toBe(false);
        expect(plainStore.isLoadPending).toBe(false)
    });

    test('supports [mergeFrom] offlineJournalConfig subclassing, owned vs borrowed lifecycle, and suppresses journal on allItems', () => {
        const sharedConn = createMemoryConnection({dbName: 'subclass-db'});

        class CustomOfflineStore extends Store {
            static config = {
                className           : 'Test.StoreLocalHydration.CustomOfflineStore',
                offlineJournalConfig: {
                    connection      : sharedConn,
                    journalStoreName: 'custom_journal'
                }
            }
        }

        Neo.setupClass(CustomOfflineStore);

        // Auto-instantiated from subclass offlineJournalConfig
        const subStore = Neo.create(CustomOfflineStore, {
            filters: [{property: 'score', value: 10}],
            history: {module: StoreHistory},
            model  : baseModel()
        });
        owned.push(subStore);

        expect(subStore.offlineJournal).toBeInstanceOf(OfflineJournal);
        expect(subStore.offlineJournal.journalStoreName).toBe('custom_journal');
        expect(subStore.offlineJournal.store).toBe(subStore);
        expect(subStore.offlineJournal.history).toBe(subStore.history);

        // allItems mirror MUST NEVER create or own an offlineJournal
        expect(subStore.allItems).toBeTruthy();
        expect(subStore.allItems.isAllItems).toBe(true);
        expect(subStore.allItems.offlineJournal).toBeNull();

        // Instance override deep-merges on top of subclass offlineJournalConfig
        const overrideStore = Neo.create(CustomOfflineStore, {
            model         : baseModel(),
            offlineJournal: {metaStoreName: 'custom_meta'}
        });
        owned.push(overrideStore);

        expect(overrideStore.offlineJournal).toBeInstanceOf(OfflineJournal);
        expect(overrideStore.offlineJournal.journalStoreName).toBe('custom_journal');
        expect(overrideStore.offlineJournal.metaStoreName).toBe('custom_meta');

        // Explicit offlineJournal: null suppresses auto-instantiation
        const suppressedStore = Neo.create(CustomOfflineStore, {
            model         : baseModel(),
            offlineJournal: null
        });
        owned.push(suppressedStore);
        expect(suppressedStore.offlineJournal).toBeNull();

        // Owned journal is destroyed on replacement and Store destroy
        const firstOwned = subStore.offlineJournal;
        subStore.offlineJournal = {connection: sharedConn, metaStoreName: 'meta2'};
        expect(firstOwned.isDestroyed).toBe(true);

        const secondOwned = subStore.offlineJournal;
        subStore.destroy();
        expect(secondOwned.isDestroyed).toBe(true);

        // Borrowed live OfflineJournal instance survives Store destroy and detaches cleanly
        const borrowed = Neo.create(OfflineJournal, {connection: sharedConn});
        owned.push(borrowed);

        const borrower = Neo.create(Store, {
            history       : {module: StoreHistory},
            model         : baseModel(),
            offlineJournal: borrowed
        });
        owned.push(borrower);

        expect(borrowed.store).toBe(borrower);
        expect(borrowed.history).toBe(borrower.history);

        borrower.destroy();
        expect(borrowed.isDestroyed).toBeFalsy();
        expect(borrowed.store).toBeNull();
        expect(borrowed.history).toBeNull()
    })
});
