/**
 * @file test/playwright/unit/data/OfflineJournal.spec.mjs
 * @summary Covers `Neo.data.History` O(1) `cursor`/`sequence` getters, `Neo.data.StoreOffline` delta
 * observation, and `Neo.data.OfflineJournal` durability, undo endpoint inversion, no-history mode,
 * non-local write suppression, snapshot persistence, cold-restart sequence continuity, ack/compact,
 * quota error isolation, lifecycle teardown, and `[mergeFrom]` subclass connection config merging.
 */

import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'OfflineJournalTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import History        from '../../../../src/data/History.mjs';
import IndexedDB      from '../../../../src/data/connection/IndexedDB.mjs';
import Model          from '../../../../src/data/Model.mjs';
import OfflineJournal from '../../../../src/data/OfflineJournal.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import Store          from '../../../../src/data/Store.mjs';
import StoreHistory   from '../../../../src/data/StoreHistory.mjs';

/**
 * @summary Creates an in-memory storage backend implementing the IndexedDB connection contract
 * (`read`, `update`, `delete`, `clear`) with optional failure injection and call inspection.
 * @param {Object} [options={}]
 * @returns {Object}
 */
function createMemoryConnection(options={}) {
    const stores = new Map([
        ['journal', new Map()],
        ['meta',    new Map()]
    ]);
    const keyPaths = {journal: 'seq', meta: 'id'};
    const stats    = {deleteCalls: [], readCalls: [], updateCalls: []};

    const getStore = storeName => {
        if (!stores.has(storeName)) {
            const err = new Error(`Object store "${storeName}" not found`);
            err.code = 'NEO_INDEXEDDB_STORE_NOT_FOUND';
            throw err
        }

        return stores.get(storeName)
    };

    const connection = {
        stores,
        stats,
        async clear({storeName='journal'}={}) {
            getStore(storeName).clear();
            return {cleared: true}
        },
        async delete({all=false, key, keys, storeName='journal'}={}) {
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
        isDestroyed: false,
        async read({key, keys, storeName='journal'}={}) {
            stats.readCalls.push({key, keys, storeName});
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
            return {data: rows, totalCount: rows.length}
        },
        async update({record, records, storeName='journal'}={}) {
            const list = Array.isArray(records) ? records : record !== undefined ? [record] : [];
            stats.updateCalls.push({count: list.length, storeName});

            if (options.failUpdate) {
                const err = options.failUpdate({list, stats, storeName});
                if (err) throw err
            }

            const map     = getStore(storeName),
                  keyPath = keyPaths[storeName] || 'id',
                  written = [];

            for (const item of list) {
                // structuredClone guarantees every persisted entry is strictly lossless plain data (zero Symbols/functions)
                const copy = structuredClone(item);
                const k    = copy[keyPath];
                map.set(k, copy);
                written.push(k)
            }

            return {count: list.length, data: list, keys: written}
        }
    };

    return connection
}

/**
 * @summary Asserts an object graph contains zero Symbol keys and survives JSON round-trip losslessly.
 * @param {*} value
 */
function expectPlainJsonWithoutSymbols(value) {
    const check = node => {
        if (node && typeof node === 'object') {
            expect(Object.getOwnPropertySymbols(node)).toEqual([]);
            Object.values(node).forEach(check)
        }
    };

    check(value);
    expect(JSON.parse(JSON.stringify(value))).toEqual(value)
}

test.describe('Neo.data.OfflineJournal, StoreOffline & History cursor/sequence', () => {
    let owned;

    test.beforeEach(() => {
        owned = []
    });

    test.afterEach(() => {
        owned.reverse().forEach(item => !item.isDestroyed && item.destroy())
    });

    const createStore = (config={}) => {
        const store = Neo.create(Store, {
            model: {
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
            },
            data: [
                {id: 1, meta: {tag: 'a'}, name: 'Blake', score: 10, updatedAt: '2026-01-01T00:00:00.000Z'},
                {id: 2, meta: {tag: 'b'}, name: 'Devon', score: 20, updatedAt: '2026-01-02T00:00:00.000Z'},
                {id: 3, meta: {tag: 'c'}, name: 'Quinn', score: 30, updatedAt: '2026-01-03T00:00:00.000Z'}
            ],
            ...config
        });

        owned.push(store);
        return store
    };

    test('Neo.data.History exposes O(1) read-only cursor and sequence getters without throwing while busy', () => {
        let busyCursor, busySequence;
        let history;

        const participant = {
            apply({direction, seal}) {
                // Reading cursor and sequence while applying must never throw (unlike exportState)
                expect(() => history.exportState()).toThrow(/busy/);
                busyCursor   = history.cursor;
                busySequence = history.sequence;
                seal();
                return {status: 'committed'}
            }
        };

        history = Neo.create(History, {participant});
        owned.push(history);

        expect(history.cursor).toBe(-1);
        expect(history.sequence).toBe(0);

        history.admit();
        expect(history.admitting).toBe(true);
        expect(() => history.exportState()).toThrow(/busy/);
        expect(history.cursor).toBe(-1);
        expect(history.sequence).toBe(0);
        history.revert();

        history.append({op: 'step-1'});
        expect(history.cursor).toBe(0);
        expect(history.sequence).toBe(1);

        history.append({op: 'step-2'});
        expect(history.cursor).toBe(1);
        expect(history.sequence).toBe(2);

        const exported = history.exportState();

        expect(history.undo()).toEqual({status: 'committed'});
        expect(busyCursor).toBe(1);
        expect(busySequence).toBe(2);
        expect(history.cursor).toBe(0);
        expect(history.sequence).toBe(2);

        expect(history.redo()).toEqual({status: 'committed'});
        expect(history.cursor).toBe(1);
        expect(history.sequence).toBe(2);

        history.hydrateState({...exported, cursor: 0});
        expect(history.cursor).toBe(0);
        expect(history.sequence).toBe(2)
    });

    for (const mode of ['eager', 'mixed', 'turbo']) {
        test(`with StoreHistory attached (${mode} mode): records single edit, batch, inverted undo, and forward redo`, async () => {
            const autoInitRecords = mode === 'eager';
            const store           = createStore({autoInitRecords, history: {module: StoreHistory}});
            const connection      = createMemoryConnection();
            const journal         = Neo.create(OfflineJournal, {
                connection,
                history: store.history,
                store
            });

            owned.push(journal);

            // In History mode, StoreOffline observer must NOT be registered (zero double notifications)
            expect(store.hasDeltaObservers()).toBe(false);

            if (mode === 'mixed') {
                // Hydrate row 1 only; row 2 stays a raw Turbo object
                expect(RecordFactory.isRecord(store.get(1))).toBe(true);
                expect(RecordFactory.isRecord(store.getRow(2))).toBe(false)
            }

            // 1. Single edit
            if (mode === 'turbo') {
                store.updateRows([{key: 1, values: {name: 'Morgan'}}])
            } else {
                store.get(1).name = 'Morgan'
            }

            // 2. Multi-row batch edit touching 2 rows in one logical step
            store.updateRows([
                {key: 1, values: {score: 15}},
                {key: 2, values: {name: 'Rowan', score: 25}}
            ]);

            // 3. Undo the multi-row batch
            expect(store.history.undo()).toEqual({status: 'committed'});

            // 4. Redo the multi-row batch
            expect(store.history.redo()).toEqual({status: 'committed'});

            await journal.flush();

            if (mode !== 'eager') {
                expect(RecordFactory.isRecord(store.getRow(2))).toBe(false)
            }

            const entries = await journal.getPendingEntries();

            expect(entries).toHaveLength(4);
            expect(journal.pendingCount).toBe(4);
            entries.forEach(expectPlainJsonWithoutSymbols);

            // Monotonic seq and unique opIds
            expect(entries.map(e => e.seq)).toEqual([1, 2, 3, 4]);
            expect(new Set(entries.map(e => e.opId)).size).toBe(4);

            // Entry 1: single edit
            expect(entries[0]).toMatchObject({
                action         : 'append',
                historyCursor  : 0,
                historySequence: 1,
                origin         : 'local',
                records        : [{after: {name: 'Morgan'}, before: {name: 'Blake'}, key: 1}],
                seq            : 1,
                state          : 'pending'
            });

            // Entry 2: multi-row batch (1 logical entry carrying both keys)
            expect(entries[1]).toMatchObject({
                action         : 'append',
                historyCursor  : 1,
                historySequence: 2,
                origin         : 'local',
                records        : [
                    {after: {score: 15}, before: {score: 10}, key: 1},
                    {after: {name: 'Rowan', score: 25}, before: {name: 'Devon', score: 20}, key: 2}
                ],
                seq  : 2,
                state: 'pending'
            });

            // Entry 3: undo MUST carry EXPLICITLY INVERTED before/after (NOT forward!)
            expect(entries[2]).toMatchObject({
                action         : 'undo',
                historyCursor  : 0,
                historySequence: 2,
                origin         : 'history',
                records        : [
                    {after: {score: 10}, before: {score: 15}, key: 1},
                    {after: {name: 'Devon', score: 20}, before: {name: 'Rowan', score: 25}, key: 2}
                ],
                seq  : 3,
                state: 'pending'
            });

            // Entry 4: redo carries forward before/after
            expect(entries[3]).toMatchObject({
                action         : 'redo',
                historyCursor  : 1,
                historySequence: 2,
                origin         : 'history',
                records        : [
                    {after: {score: 15}, before: {score: 10}, key: 1},
                    {after: {name: 'Rowan', score: 25}, before: {name: 'Devon', score: 20}, key: 2}
                ],
                seq  : 4,
                state: 'pending'
            })
        })
    }

    for (const mode of ['eager', 'mixed', 'turbo']) {
        test(`without StoreHistory (history: null, ${mode} mode): records accurate before/after, skips no-ops and rolled-back batches`, async () => {
            const autoInitRecords = mode === 'eager';
            const store           = createStore({autoInitRecords, history: null});
            const connection      = createMemoryConnection();
            const journal         = Neo.create(OfflineJournal, {
                connection,
                history: null,
                store
            });

            owned.push(journal);

            expect(store.hasDeltaObservers()).toBe(true);

            if (mode === 'mixed') {
                expect(RecordFactory.isRecord(store.get(1))).toBe(true);
                expect(RecordFactory.isRecord(store.getRow(2))).toBe(false)
            }

            // 1. Single edit: Blake -> Morgan
            if (mode === 'turbo') {
                store.updateRows([{key: 1, values: {name: 'Morgan'}}])
            } else {
                store.get(1).name = 'Morgan'
            }

            // 2. Multi-row batch: Devon -> Morgan (distinguishing Blake->Morgan vs Devon->Morgan!), plus Date & nested Object
            const nextDate = new Date('2026-06-15T12:00:00.000Z');
            store.updateRows([
                {key: 2, values: {name: 'Morgan', updatedAt: nextDate}},
                {key: 3, values: {meta: {tag: 'updated'}, score: 35}}
            ]);

            // 3. True no-op: Morgan -> Morgan must produce 0 entries
            if (mode === 'turbo') {
                store.updateRows([{key: 1, values: {name: 'Morgan'}}])
            } else {
                store.get(1).name = 'Morgan'
            }

            // 4. Rolled-back updateRows (undeclared field on second row throws) must produce 0 entries
            expect(() => store.updateRows([
                {key: 1, values: {score: 999}},
                {key: 2, values: {undeclaredField: 'boom'}}
            ])).toThrow(TypeError);
            expect(store.getRow(1).score).toBe(10);

            await journal.flush();

            if (mode !== 'eager') {
                expect(RecordFactory.isRecord(store.getRow(2))).toBe(false)
            }

            const entries = await journal.getPendingEntries();

            expect(entries).toHaveLength(2);
            expect(journal.pendingCount).toBe(2);
            entries.forEach(expectPlainJsonWithoutSymbols);

            expect(entries[0]).toMatchObject({
                action         : 'edit',
                historyCursor  : null,
                historySequence: null,
                origin         : 'local',
                records        : [{after: {name: 'Morgan'}, before: {name: 'Blake'}, key: 1}],
                seq            : 1,
                state          : 'pending'
            });

            expect(entries[1]).toMatchObject({
                action         : 'edit',
                historyCursor  : null,
                historySequence: null,
                origin         : 'local',
                records        : [
                    {
                        after : {name: 'Morgan', updatedAt: '2026-06-15T12:00:00.000Z'},
                        before: {name: 'Devon',  updatedAt: '2026-01-02T00:00:00.000Z'},
                        key   : 2
                    },
                    {
                        after : {meta: {tag: 'updated'}, score: 35},
                        before: {meta: {tag: 'c'}, score: 30},
                        key   : 3
                    }
                ],
                seq  : 2,
                state: 'pending'
            })
        })
    }

    test('suppresses journal entries for hydrate, sync, and StoreHistory#hydrateState in both modes', async () => {
        // History mode
        const storeWithHistory = createStore({history: {module: StoreHistory}});
        const conn1            = createMemoryConnection();
        const journal1         = Neo.create(OfflineJournal, {
            connection: conn1,
            history   : storeWithHistory.history,
            store     : storeWithHistory
        });

        owned.push(journal1);

        // Prepare a valid snapshot from an isolated store
        const donorStore = createStore({history: {module: StoreHistory}});
        donorStore.get(1).name = 'Seeded';
        const snapshot = donorStore.history.exportState();

        storeWithHistory.runWithWriteOrigin('hydrate', () => {
            storeWithHistory.get(1).name = 'Seeded';
            storeWithHistory.updateRows([{key: 2, values: {score: 200}}])
        });
        storeWithHistory.runWithWriteOrigin('sync', () => {
            storeWithHistory.get(3).score = 300;
            storeWithHistory.updateRows([{key: 2, values: {name: 'Synced'}}])
        });
        storeWithHistory.history.hydrateState(snapshot);

        await journal1.flush();
        expect(await journal1.getPendingEntries()).toEqual([]);
        expect(journal1.pendingCount).toBe(0);

        // No-history mode
        const storeNoHistory = createStore({history: null});
        const conn2          = createMemoryConnection();
        const journal2       = Neo.create(OfflineJournal, {
            connection: conn2,
            history   : null,
            store     : storeNoHistory
        });

        owned.push(journal2);

        storeNoHistory.runWithWriteOrigin('hydrate', () => {
            storeNoHistory.get(1).name = 'Hydrated';
            storeNoHistory.updateRows([{key: 2, values: {score: 222}}])
        });
        storeNoHistory.runWithWriteOrigin('sync', () => {
            storeNoHistory.get(3).score = 333;
            storeNoHistory.updateRows([{key: 1, values: {score: 111}}])
        });

        await journal2.flush();
        expect(await journal2.getPendingEntries()).toEqual([]);
        expect(journal2.pendingCount).toBe(0)
    });

    test('persists mid-stack StoreHistory snapshot and recovery metadata and reloads cleanly', async () => {
        const store      = createStore({history: {module: StoreHistory}});
        const connection = createMemoryConnection();
        const journal1   = Neo.create(OfflineJournal, {
            connection,
            history   : store.history,
            recoveryId: 'recovery-lineage-1',
            store
        });

        owned.push(journal1);

        // 3 edits then 1 undo -> mid-stack cursor === 1 (canUndo && canRedo)
        store.get(1).name = 'Step-1';
        store.get(1).name = 'Step-2';
        store.get(1).name = 'Step-3';
        expect(store.history.undo()).toEqual({status: 'committed'});
        expect(store.get(1).name).toBe('Step-2');
        expect(store.history.cursor).toBe(1);

        await journal1.flush();
        journal1.destroy();

        // Simulate cold restart with fresh journal & fresh store/history at restored 'Step-2' state
        const journal2 = Neo.create(OfflineJournal, {connection});
        owned.push(journal2);

        const loadedSnapshot = await journal2.loadHistorySnapshot();
        const loadedMeta     = await journal2.loadRecoveryMeta();

        expect(loadedSnapshot).toMatchObject({cursor: 1, sequence: 3, version: 1});
        expect(loadedSnapshot.rows).toHaveLength(3);
        expect(loadedMeta).toMatchObject({
            historyCursor  : 1,
            historySequence: 3,
            journalHeadSeq : 4,
            recoveryId     : 'recovery-lineage-1'
        });

        const freshStore = createStore({
            data: [
                {id: 1, meta: {tag: 'a'}, name: 'Step-2', score: 10, updatedAt: '2026-01-01T00:00:00.000Z'},
                {id: 2, meta: {tag: 'b'}, name: 'Devon',  score: 20, updatedAt: '2026-01-02T00:00:00.000Z'},
                {id: 3, meta: {tag: 'c'}, name: 'Quinn',  score: 30, updatedAt: '2026-01-03T00:00:00.000Z'}
            ],
            history: {module: StoreHistory}
        });

        // Direct one-line hydrateState compatibility
        freshStore.history.hydrateState(loadedSnapshot);
        expect(freshStore.history.cursor).toBe(1);
        expect(freshStore.history.canUndo).toBe(true);
        expect(freshStore.history.canRedo).toBe(true);

        expect(freshStore.history.undo()).toEqual({status: 'committed'});
        expect(freshStore.get(1).name).toBe('Step-1');
        expect(freshStore.history.redo()).toEqual({status: 'committed'});
        expect(freshStore.get(1).name).toBe('Step-2');
        expect(freshStore.history.redo()).toEqual({status: 'committed'});
        expect(freshStore.get(1).name).toBe('Step-3')
    });

    test('maintains monotonic seq and pendingCount across cold restarts and full compaction', async () => {
        const connection = createMemoryConnection();

        const store1   = createStore({history: null});
        const journal1 = Neo.create(OfflineJournal, {connection, store: store1});
        owned.push(journal1);

        store1.get(1).name = 'Edit-1';
        store1.get(2).name = 'Edit-2';
        await journal1.flush();
        journal1.destroy();

        // First cold restart: entries 1 and 2 exist
        const store2   = createStore({history: null});
        const journal2 = Neo.create(OfflineJournal, {connection, store: store2});
        owned.push(journal2);

        const restoredPending = await journal2.getPendingEntries();
        expect(restoredPending.map(e => e.seq)).toEqual([1, 2]);
        expect(journal2.pendingCount).toBe(2);

        store2.get(3).name = 'Edit-3';
        await journal2.flush();

        const afterRestart = await journal2.getPendingEntries();
        expect(afterRestart.map(e => e.seq)).toEqual([1, 2, 3]);
        expect(new Set(afterRestart.map(e => e.opId)).size).toBe(3);
        expect(journal2.pendingCount).toBe(3);

        // Ack all 3 and compact entire journal store to empty
        await journal2.markAcked({opIds: afterRestart.map(e => e.opId)});
        const compacted = await journal2.compact();
        expect(compacted).toEqual({removedCount: 3, upToSeq: null});
        expect(journal2.pendingCount).toBe(0);
        journal2.destroy();

        // Second cold restart after full compaction: next seq MUST be 4 (not 1!)
        const store3   = createStore({history: null});
        const journal3 = Neo.create(OfflineJournal, {connection, store: store3});
        owned.push(journal3);

        store3.get(1).score = 44;
        await journal3.flush();

        const postCompact = await journal3.getPendingEntries();
        expect(postCompact.map(e => e.seq)).toEqual([4]);
        expect(journal3.pendingCount).toBe(1)
    });

    test('markAcked and compact selectively remove acked entries and never delete pending entries', async () => {
        const store      = createStore({history: null});
        const connection = createMemoryConnection();
        const journal    = Neo.create(OfflineJournal, {connection, store});
        const events     = [];

        owned.push(journal);
        journal.on({
            compact     : e => events.push({type: 'compact', ...e}),
            entriesAcked: e => events.push({type: 'entriesAcked', ...e})
        });

        store.get(1).score = 11;
        store.get(1).score = 12;
        store.get(1).score = 13;
        store.get(1).score = 14;
        await journal.flush();

        const all = await journal.getPendingEntries();
        expect(all.map(e => e.seq)).toEqual([1, 2, 3, 4]);

        // Ack seq 1 and seq 3; leave seq 2 and seq 4 pending
        const acked = await journal.markAcked({opIds: [all[0].opId, all[2].opId]});
        expect(acked).toEqual({ackedCount: 2, opIds: [all[0].opId, all[2].opId]});
        expect(journal.pendingCount).toBe(2);
        expect((await journal.getPendingEntries()).map(e => e.seq)).toEqual([2, 4]);

        // Compact upToSeq: 2 -> deletes ONLY seq 1 (acked); preserves seq 2 (pending) and seq 3 (acked > 2)
        const c1 = await journal.compact({upToSeq: 2});
        expect(c1).toEqual({removedCount: 1, upToSeq: 2});
        expect([...connection.stores.get('journal').keys()]).toEqual([2, 3, 4]);

        // Compact without upToSeq -> deletes seq 3 (acked); NEVER deletes pending seq 2 or seq 4
        const c2 = await journal.compact();
        expect(c2).toEqual({removedCount: 1, upToSeq: null});
        expect([...connection.stores.get('journal').keys()]).toEqual([2, 4]);
        expect(journal.pendingCount).toBe(2);
        expect(events.map(e => e.type)).toEqual(['entriesAcked', 'compact', 'compact'])
    });

    test('emits journalError on quota failure without corrupting Store state or poisoning subsequent writes', async () => {
        let writeAttempt = 0;

        const connection = createMemoryConnection({
            failUpdate({storeName}) {
                if (storeName === 'journal' && ++writeAttempt === 2) {
                    const err = new Error('Storage quota exceeded');
                    err.code = 'NEO_INDEXEDDB_QUOTA_EXCEEDED';
                    return err
                }
            }
        });

        const store   = createStore({history: null});
        const journal = Neo.create(OfflineJournal, {connection, store});
        const errors  = [];

        owned.push(journal);
        journal.on('journalError', data => errors.push(data));

        // Fire 3 edits synchronously without awaiting between them
        store.get(1).score = 101;
        store.get(1).score = 102;
        store.get(1).score = 103;

        // flush() must signal incomplete durability rather than silently resolving after a rejected write
        await expect(journal.flush()).rejects.toMatchObject({
            code: 'NEO_OFFLINE_JOURNAL_FLUSH_INCOMPLETE'
        });

        // Store holds all 3 in-memory edits intact
        expect(store.get(1).score).toBe(103);

        // Exactly 1 quota error emitted for the second write
        expect(errors).toHaveLength(1);
        expect(errors[0].operation).toBe('persistEntry');
        expect(errors[0].error.code).toBe('NEO_INDEXEDDB_QUOTA_EXCEEDED');

        // First and third writes both persisted cleanly (write queue was NOT poisoned)
        const pending = await journal.getPendingEntries();
        expect(pending).toHaveLength(2);
        expect(pending.map(e => e.records[0].after.score)).toEqual([101, 103]);
        expect(journal.pendingCount).toBe(2);

        // Subsequent writes and flush() remain healthy and resolve cleanly
        store.get(1).score = 104;
        await journal.flush();
        const afterNext = await journal.getPendingEntries();
        expect(afterNext.map(e => e.records[0].after.score)).toEqual([101, 103, 104]);
        expect(journal.pendingCount).toBe(3)
    });

    test('reactive config reassignment, destroy teardown, and subclass [mergeFrom] connectionConfig merging', async () => {
        const storeA = createStore({history: {module: StoreHistory}});
        const storeB = createStore({history: null});
        const connA  = createMemoryConnection();
        const connB  = createMemoryConnection();

        const journal = Neo.create(OfflineJournal, {
            connection: connA,
            history   : storeA.history,
            store     : storeA
        });

        owned.push(journal);

        expect(storeA.hasDeltaObservers()).toBe(false);

        // Switch history -> null: binds StoreOffline delta observer on storeA
        journal.history = null;
        expect(storeA.hasDeltaObservers()).toBe(true);
        storeA.get(1).name = 'Via-StoreOffline';
        await journal.flush();
        expect((await journal.getPendingEntries()).map(e => e.action)).toEqual(['edit']);

        // Switch store -> storeB and connection -> connB
        journal.connection = connB;
        journal.store      = storeB;
        expect(storeA.hasDeltaObservers()).toBe(false);
        expect(storeB.hasDeltaObservers()).toBe(true);

        // Old store edits are no longer captured
        storeA.get(1).name = 'Ignored-After-Detach';
        storeB.get(1).name = 'Captured-On-B';
        await journal.flush();

        expect(await journal.getPendingEntries()).toHaveLength(1);
        expect((await journal.getPendingEntries())[0].records[0].after.name).toBe('Captured-On-B');

        // Destroy detaches observers and does NOT destroy borrowed connection
        journal.destroy();
        expect(storeB.hasDeltaObservers()).toBe(false);
        expect(connB.isDestroyed).toBe(false);

        // Two-Operation Consumer Check: subclass customizing connectionConfig via [mergeFrom]
        class CustomOfflineJournal extends OfflineJournal {
            static config = {
                className       : 'Test.OfflineJournal.Custom',
                connectionConfig: {
                    dbName : 'custom-subclass-db',
                    version: 3
                }
            }
        }

        Neo.setupClass(CustomOfflineJournal);

        const subDefault = Neo.create(CustomOfflineJournal);
        owned.push(subDefault);

        expect(subDefault.connection).toBeInstanceOf(IndexedDB);
        expect(subDefault.connection.dbName).toBe('custom-subclass-db');
        expect(subDefault.connection.version).toBe(3);
        expect(subDefault.connection.objectStores.map(s => s.name)).toEqual(['journal', 'meta']);

        const ownedConn = subDefault.connection;
        subDefault.destroy();
        expect(ownedConn.isDestroyed).toBe(true);

        // Instance connection override deep-merges on top of subclass connectionConfig
        const subOverride = Neo.create(CustomOfflineJournal, {
            connection: {dbName: 'override-instance-db'}
        });
        owned.push(subOverride);

        expect(subOverride.connection).toBeInstanceOf(IndexedDB);
        expect(subOverride.connection.dbName).toBe('override-instance-db');
        expect(subOverride.connection.version).toBe(3);

        // Explicit connection: null disables connection creation even when subclass defines connectionConfig
        const subDisabled = Neo.create(CustomOfflineJournal, {connection: null});
        owned.push(subDisabled);
        expect(subDisabled.connection).toBeNull()
    });

    test('binds listeners once regardless of set() config order and detaches cleanly', async () => {
        for (const order of ['store-first', 'history-first']) {
            const storeA = createStore({history: {module: StoreHistory}});
            const storeB = createStore({history: {module: StoreHistory}});
            const connA  = createMemoryConnection();
            const connB  = createMemoryConnection();

            const journal = Neo.create(OfflineJournal, {
                connection: connA,
                history   : storeA.history,
                store     : storeA
            });

            owned.push(journal);

            storeA.get(1).name = 'Edit-A';
            await journal.flush();

            // Rebind to B in both config key orders
            if (order === 'store-first') {
                journal.set({connection: connB, store: storeB, history: storeB.history})
            } else {
                journal.set({connection: connB, history: storeB.history, store: storeB})
            }

            storeB.get(1).name = 'Edit-B';
            await journal.flush();

            const entriesA = [...connA.stores.get('journal').values()];
            const entriesB = [...connB.stores.get('journal').values()];

            expect(entriesA, `${order}: A entries`).toHaveLength(1);
            expect(entriesB, `${order}: B entries`).toHaveLength(1);
            expect(entriesB[0].records[0].after.name).toBe('Edit-B');
            expect(journal.pendingCount).toBe(1);

            // Detach B completely: subsequent edits on B must produce zero entries
            journal.set({history: null, store: null});
            storeB.get(1).name = 'After-Detach-B';
            await journal.flush();

            expect([...connB.stores.get('journal').values()], `${order}: B after detach`).toHaveLength(1);
            journal.destroy()
        }
    });

    test('isolates pending writes and snapshots to their original owner across same-task and entryPersisted rebinds', async () => {
        // 1. Same-task rebind WITHOUT flushing first (History mode)
        const storeA = createStore({history: {module: StoreHistory}});
        const storeB = createStore({history: {module: StoreHistory}});
        const connA  = createMemoryConnection();
        const connB  = createMemoryConnection();

        const journal = Neo.create(OfflineJournal, {
            connection: connA,
            history   : storeA.history,
            store     : storeA
        });

        owned.push(journal);

        storeA.get(1).name = 'Only-In-A';
        journal.set({connection: connB, store: storeB, history: storeB.history});
        storeB.get(1).name = 'Only-In-B';

        await journal.flush();

        const rowsA = [...connA.stores.get('journal').values()];
        const rowsB = [...connB.stores.get('journal').values()];
        const snapA = connA.stores.get('meta').get('historySnapshot');
        const snapB = connB.stores.get('meta').get('historySnapshot');

        expect(rowsA).toHaveLength(1);
        expect(rowsA[0].records[0].after.name).toBe('Only-In-A');
        expect(snapA.snapshot.rows[0].records[0].after.name).toBe('Only-In-A');

        expect(rowsB).toHaveLength(1);
        expect(rowsB[0].records[0].after.name).toBe('Only-In-B');
        expect(snapB.snapshot.rows[0].records[0].after.name).toBe('Only-In-B');
        expect(journal.pendingCount).toBe(1);
        journal.destroy();

        // 2. Same-task rebind WITHOUT flushing first (no-History mode)
        const rawA   = createStore({history: null});
        const rawB   = createStore({history: null});
        const rConnA = createMemoryConnection();
        const rConnB = createMemoryConnection();

        const rawJournal = Neo.create(OfflineJournal, {
            connection: rConnA,
            history   : null,
            store     : rawA
        });

        owned.push(rawJournal);

        rawA.get(1).name = 'Raw-A';
        rawJournal.set({connection: rConnB, store: rawB});
        rawB.get(1).name = 'Raw-B';

        await rawJournal.flush();

        expect([...rConnA.stores.get('journal').values()].map(e => e.records[0].after.name)).toEqual(['Raw-A']);
        expect([...rConnB.stores.get('journal').values()].map(e => e.records[0].after.name)).toEqual(['Raw-B']);
        expect(rawJournal.pendingCount).toBe(1);
        rawJournal.destroy();

        // 3. Rebinding inside an entryPersisted listener keeps A's row AND snapshot in A, never B
        const cbStoreA = createStore({history: {module: StoreHistory}});
        const cbStoreB = createStore({history: {module: StoreHistory}});
        const cbConnA  = createMemoryConnection();
        const cbConnB  = createMemoryConnection();

        const cbJournal = Neo.create(OfflineJournal, {
            connection: cbConnA,
            history   : cbStoreA.history,
            store     : cbStoreA
        });

        owned.push(cbJournal);

        let switched = false;
        cbJournal.on('entryPersisted', () => {
            if (!switched) {
                switched = true;
                cbJournal.set({connection: cbConnB, store: cbStoreB, history: cbStoreB.history});
                cbStoreB.get(1).name = 'From-Callback-B'
            }
        });

        cbStoreA.get(1).name = 'From-A-Before-Switch';
        await cbJournal.flush();

        expect([...cbConnA.stores.get('journal').values()].map(e => e.records[0].after.name)).toEqual(['From-A-Before-Switch']);
        expect(cbConnA.stores.get('meta').get('historySnapshot').snapshot.rows[0].records[0].after.name).toBe('From-A-Before-Switch');
        expect([...cbConnB.stores.get('journal').values()].map(e => e.records[0].after.name)).toEqual(['From-Callback-B']);
        expect(cbConnB.stores.get('meta').get('historySnapshot').snapshot.rows[0].records[0].after.name).toBe('From-Callback-B');
        expect(cbJournal.pendingCount).toBe(1)
    });

    test('preserves commit order across all 4 direct/batch listener edit combinations without History and keeps rollback clean', async () => {
        const combos = [
            {inner: 'direct', outer: 'direct'},
            {inner: 'batch',  outer: 'direct'},
            {inner: 'direct', outer: 'batch'},
            {inner: 'batch',  outer: 'batch'}
        ];

        for (const {inner, outer} of combos) {
            const store      = createStore({autoInitRecords: true, history: null});
            const connection = createMemoryConnection();
            const journal    = Neo.create(OfflineJournal, {connection, history: null, store});

            owned.push(journal);

            let fired = false;
            store.on('recordChange', () => {
                if (fired) return;
                fired = true;

                if (inner === 'direct') {
                    store.get(1).set({name: 'second'})
                } else {
                    store.updateRows([{key: 1, values: {name: 'second'}}])
                }
            });

            if (outer === 'direct') {
                store.get(1).set({name: 'first'})
            } else {
                store.updateRows([{key: 1, values: {name: 'first'}}])
            }

            // Rolling back a batch must still produce zero entries
            expect(() => store.updateRows([
                {key: 1, values: {score: 999}},
                {key: 2, values: {undeclared: 'fail'}}
            ])).toThrow(TypeError);

            await journal.flush();

            const entries = await journal.getPendingEntries();
            expect(entries, `${outer}->${inner}`).toHaveLength(2);
            expect(entries[0], `${outer}->${inner} seq 1`).toMatchObject({
                records: [{after: {name: 'first'}, before: {name: 'Blake'}, key: 1}],
                seq    : 1
            });
            expect(entries[1], `${outer}->${inner} seq 2`).toMatchObject({
                records: [{after: {name: 'second'}, before: {name: 'first'}, key: 1}],
                seq    : 2
            });

            // Replaying from Blake in seq order must match every preimage and end at 'second'
            let replayed = 'Blake';
            for (const entry of entries) {
                expect(replayed).toBe(entry.records[0].before.name);
                replayed = entry.records[0].after.name
            }
            expect(replayed).toBe('second');

            journal.destroy();
            store.destroy()
        }
    });

    test('preserves compact sequence floor, truthful stale snapshot provenance, and recoveryId lineage across reopen', async () => {
        // 1. Failed journalHead write during compact() must NOT delete acked rows or reset seq to 1
        let   failHead  = false;
        const floorConn = createMemoryConnection({
            failUpdate({list, storeName}) {
                if (failHead && storeName === 'meta' && list.some(item => item.id === 'journalHead')) {
                    return new Error('journalHead metadata write failed')
                }
            }
        });
        const floorStore   = createStore({history: null});
        const floorJournal = Neo.create(OfflineJournal, {connection: floorConn, history: null, store: floorStore});
        owned.push(floorJournal);

        floorStore.get(1).name = 'First';
        floorStore.get(1).name = 'Second';
        await floorJournal.flush();

        const pendingBeforeCompact = await floorJournal.getPendingEntries();
        await floorJournal.markAcked({opIds: pendingBeforeCompact.map(e => e.opId)});

        failHead = true;
        await expect(floorJournal.compact()).rejects.toThrow(/journalHead/);
        failHead = false;

        // Both acked rows stay intact as sequence-floor proof
        expect([...floorConn.stores.get('journal').keys()].sort((a, b) => a - b)).toEqual([1, 2]);
        floorJournal.destroy();

        const reopenedFloorStore   = createStore({history: null});
        const reopenedFloorJournal = Neo.create(OfflineJournal, {connection: floorConn, history: null, store: reopenedFloorStore});
        owned.push(reopenedFloorJournal);

        reopenedFloorStore.get(1).name = 'Third';
        await reopenedFloorJournal.flush();
        expect((await reopenedFloorJournal.getPendingEntries()).map(e => e.seq)).toEqual([3]);
        reopenedFloorJournal.destroy();

        // 2. Failed Undo snapshot write -> ack + compact + reopen exposes stale snapshot truthfully
        let   snapshotWrites = 0;
        const snapConn       = createMemoryConnection({
            failUpdate({list, storeName}) {
                if (storeName === 'meta' && list.some(item => item.id === 'historySnapshot')) {
                    if (++snapshotWrites === 2) {
                        return new Error('Undo snapshot write failed')
                    }
                }
            }
        });
        const snapStore   = createStore({history: {module: StoreHistory}});
        const snapJournal = Neo.create(OfflineJournal, {
            connection: snapConn,
            history   : snapStore.history,
            recoveryId: 'lineage-stale-check',
            store     : snapStore
        });
        owned.push(snapJournal);

        snapStore.get(1).name = 'Edited';
        expect(snapStore.history.undo()).toEqual({status: 'committed'});

        await expect(snapJournal.flush()).rejects.toMatchObject({
            code: 'NEO_OFFLINE_JOURNAL_FLUSH_INCOMPLETE'
        });

        const snapEntries = await snapJournal.getPendingEntries();
        expect(snapEntries.map(e => e.seq)).toEqual([1, 2]);
        await snapJournal.markAcked({opIds: snapEntries.map(e => e.opId)});
        await snapJournal.compact();
        snapJournal.destroy();

        const reopenedSnapJournal = Neo.create(OfflineJournal, {connection: snapConn});
        owned.push(reopenedSnapJournal);

        expect(await reopenedSnapJournal.loadHistorySnapshot()).toBeNull();
        expect(await reopenedSnapJournal.loadRecoveryMeta()).toMatchObject({
            historyCursor  : null,
            historySequence: null,
            journalHeadSeq : 2,
            recoveryId     : 'lineage-stale-check',
            snapshotHeadSeq: 1,
            snapshotStale  : true
        });
        reopenedSnapJournal.destroy();

        // 3. Normal reopen without explicit recoveryId preserves persisted lineage across hydrate + undo
        const lineageConn   = createMemoryConnection();
        const lineageStore1 = createStore({history: {module: StoreHistory}});
        const lineageJ1     = Neo.create(OfflineJournal, {
            connection: lineageConn,
            history   : lineageStore1.history,
            store     : lineageStore1
        });
        owned.push(lineageJ1);

        lineageStore1.get(1).name = 'V1';
        await lineageJ1.flush();
        const initialRecoveryId = (await lineageJ1.loadRecoveryMeta()).recoveryId;
        expect(typeof initialRecoveryId).toBe('string');
        expect(initialRecoveryId.length).toBeGreaterThan(0);
        lineageJ1.destroy();

        const lineageStore2 = createStore({
            data: [
                {id: 1, meta: {tag: 'a'}, name: 'V1',    score: 10, updatedAt: '2026-01-01T00:00:00.000Z'},
                {id: 2, meta: {tag: 'b'}, name: 'Devon', score: 20, updatedAt: '2026-01-02T00:00:00.000Z'},
                {id: 3, meta: {tag: 'c'}, name: 'Quinn', score: 30, updatedAt: '2026-01-03T00:00:00.000Z'}
            ],
            history: {module: StoreHistory}
        });
        const lineageJ2 = Neo.create(OfflineJournal, {
            connection: lineageConn,
            history   : lineageStore2.history,
            store     : lineageStore2
        });
        owned.push(lineageJ2);

        const persistedSnap = await lineageJ2.loadHistorySnapshot();
        lineageStore2.history.hydrateState(persistedSnap);
        expect(lineageStore2.history.undo()).toEqual({status: 'committed'});
        await lineageJ2.flush();

        const afterUndoMeta = await lineageJ2.loadRecoveryMeta();
        expect(lineageJ2.recoveryId).toBe(initialRecoveryId);
        expect(afterUndoMeta).toMatchObject({
            historyCursor  : -1,
            historySequence: 1,
            journalHeadSeq : 2,
            recoveryId     : initialRecoveryId,
            snapshotHeadSeq: 2,
            snapshotStale  : false
        })
    });

    test('isolates throwing entryPersisted listeners from entry and snapshot durability', async () => {
        const store      = createStore({history: {module: StoreHistory}});
        const connection = createMemoryConnection();
        const journal    = Neo.create(OfflineJournal, {connection, history: store.history, store});
        const errors     = [];
        const logSpy     = Neo.logError;
        const logged     = [];

        owned.push(journal);
        journal.on('journalError', data => errors.push(data));
        journal.on('entryPersisted', () => {
            throw new Error('subscriber boom')
        });

        Neo.logError = err => logged.push(err);

        try {
            store.get(1).name = 'Committed-Despite-Listener';
            await journal.flush()
        } finally {
            Neo.logError = logSpy
        }

        // Entry AND history snapshot must both be committed with zero misleading persistEntry journalErrors
        expect(errors).toEqual([]);
        expect(logged).toHaveLength(1);
        expect(logged[0].message).toBe('subscriber boom');
        expect((await journal.getPendingEntries()).map(e => e.records[0].after.name)).toEqual(['Committed-Despite-Listener']);
        expect(journal.pendingCount).toBe(1);

        const snapshot = await journal.loadHistorySnapshot();
        expect(snapshot).toMatchObject({cursor: 0, sequence: 1, version: 1});
        expect(snapshot.rows[0].records[0].after.name).toBe('Committed-Despite-Listener')
    });

    test('preserves StoreHistory#readValues override during batch capture and replay, and routes pendingCount through updatePendingCount', async () => {
        // 1. StoreHistory subclass overriding readValues (trimming names) with AND without OfflineJournal
        const readCalls = [];

        class TrimmingStoreHistory extends StoreHistory {
            static config = {
                className: 'Test.OfflineJournal.TrimmingStoreHistory'
            }

            readValues(item, names) {
                const raw = super.readValues(item, names);

                readCalls.push({names: [...names], raw: {...raw}});

                if (typeof raw.name === 'string') {
                    raw.name = raw.name.trim()
                }

                return raw
            }
        }

        Neo.setupClass(TrimmingStoreHistory);

        for (const attachJournal of [false, true]) {
            readCalls.length = 0;

            const store = createStore({
                data: [
                    {id: 1, meta: {tag: 'a'}, name: '  Blake  ', score: 10, updatedAt: '2026-01-01T00:00:00.000Z'},
                    {id: 2, meta: {tag: 'b'}, name: '  Devon  ', score: 20, updatedAt: '2026-01-02T00:00:00.000Z'}
                ],
                history: {module: TrimmingStoreHistory}
            });

            const connection = createMemoryConnection();
            let   journal    = null;

            if (attachJournal) {
                journal = Neo.create(OfflineJournal, {
                    connection,
                    history: store.history,
                    store
                });
                owned.push(journal)
            }

            store.updateRows([
                {key: 1, values: {name: 'Morgan'}},
                {key: 2, values: {name: 'Rowan'}}
            ]);

            // Two rows captured -> readValues override invoked twice during capture
            expect(readCalls, `attachJournal=${attachJournal} capture calls`).toHaveLength(2);

            // Undo checks current values via readValues and restores the trimmed before values
            expect(store.history.undo()).toEqual({status: 'committed'});
            expect(store.get(1).name).toBe('Blake');
            expect(store.get(2).name).toBe('Devon');
            expect(readCalls.length).toBeGreaterThanOrEqual(4);

            if (journal) {
                await journal.flush();
                const entries = await journal.getPendingEntries();
                expect(entries).toHaveLength(2);
                expect(entries[0].records[0].before.name).toBe('Blake');
                expect(entries[1].records[0].after.name).toBe('Blake')
            }
        }

        // 2. OfflineJournal subclass overriding @protected updatePendingCount
        const observedCounts = [];

        class ObservingOfflineJournal extends OfflineJournal {
            static config = {
                className: 'Test.OfflineJournal.ObservingPendingCount'
            }

            updatePendingCount(count) {
                observedCounts.push(count);
                return super.updatePendingCount(count)
            }
        }

        Neo.setupClass(ObservingOfflineJournal);

        const store      = createStore({history: null});
        const connection = createMemoryConnection();
        const journal    = Neo.create(ObservingOfflineJournal, {connection, history: null, store});
        owned.push(journal);

        store.get(1).name = 'Count-1';
        store.get(1).name = 'Count-2';
        await journal.flush();

        const entries = await journal.getPendingEntries();
        await journal.markAcked({opIds: [entries[0].opId]});

        const conn2 = createMemoryConnection();
        journal.connection = conn2;

        expect(observedCounts).toEqual([0, 1, 2, 1, 0]);
        expect(journal.pendingCount).toBe(0)
    })
});
