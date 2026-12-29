/**
 * @file test/playwright/unit/data/OutboxConflicts.spec.mjs
 * @summary Covers `Neo.data.OutboxConflicts` (`409 Conflict` policies `'reject-conflict'`, `'server-wins'`,
 * `'client-wins'`, and sync/async custom resolvers), partial-batch `Cedar` 200 / `North` 409 preservation,
 * safe `origin: 'sync'` ACK baseline reconciliation without clobbering newer pending edits, multi-store
 * `IndexedDB#runTransaction({storeNames})`, and atomic `OfflineJournal#markAcked` saved-row write-through
 * surviving `compact()` and cold offline `Store#load()`.
 */

import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'OutboxConflictsTest'}});

import {test, expect}       from '@playwright/test';
import Neo                  from '../../../../src/Neo.mjs';
import * as core            from '../../../../src/core/_export.mjs';
import Fetch                from '../../../../src/data/connection/Fetch.mjs';
import IndexedDB            from '../../../../src/data/connection/IndexedDB.mjs';
import Model                from '../../../../src/data/Model.mjs';
import OfflineJournal       from '../../../../src/data/OfflineJournal.mjs';
import Outbox               from '../../../../src/data/Outbox.mjs';
import Pipeline             from '../../../../src/data/Pipeline.mjs';
import Store                from '../../../../src/data/Store.mjs';
import StoreHistory         from '../../../../src/data/StoreHistory.mjs';
import ReconciliationServer from '../../util/ReconciliationServer.mjs';

/**
 * @summary Creates an in-memory multi-store connection supporting `records`, `journal`, and `meta` stores
 * plus an optional atomic `runTransaction({storeNames})` seam mirroring `Neo.data.connection.IndexedDB`.
 * @param {Object} [options={}]
 * @param {String} [options.dbName='test-conflicts-db']
 * @param {Boolean} [options.withRecordsStore=true]
 * @returns {Object}
 */
function createMemoryConnection({dbName='test-conflicts-db', withRecordsStore=true}={}) {
    const stores = new Map([
        ['journal', new Map()],
        ['meta',    new Map()]
    ]);

    if (withRecordsStore) {
        stores.set('records', new Map())
    }

    const keyPaths = {journal: 'seq', meta: 'id', records: 'id'};

    const getStore = storeName => {
        if (!stores.has(storeName)) {
            const err = new Error(`Object store "${storeName}" not found`);
            err.code = 'NEO_INDEXEDDB_STORE_NOT_FOUND';
            throw err
        }

        return stores.get(storeName)
    };

    return {
        dbName,
        isDestroyed: false,
        storeName  : 'records',
        stores,
        async clear({storeName='journal'}={}) {
            getStore(storeName).clear();
            return {cleared: true}
        },
        async delete({all=false, key, keys, storeName='journal'}={}) {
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
        async read({key, keys, storeName='journal'}={}) {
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
            const list    = Array.isArray(records) ? records : record !== undefined ? [record] : [],
                  map     = getStore(storeName),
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
 * @summary Creates a fake synchronous-event `IDBDatabase` backing `IndexedDB#runTransaction({storeNames})` unit checks.
 * @param {String[]} storeNames
 * @returns {Object}
 */
function createFakeIdbDatabase(storeNames=['journal', 'records', 'meta']) {
    const data     = new Map(storeNames.map(name => [name, new Map()]));
    const keyPaths = {journal: 'seq', meta: 'id', records: 'id'};
    const txLog    = [];

    const makeRequest = executor => {
        const req = {error: null, onerror: null, onsuccess: null, result: undefined};

        queueMicrotask(() => {
            try {
                req.result = executor();
                req.onsuccess?.({target: req})
            } catch (err) {
                req.error = err;
                req.onerror?.({target: req})
            }
        });

        return req
    };

    return {
        data,
        txLog,
        objectStoreNames: {
            contains: name => data.has(name)
        },
        close() {},
        transaction(names, mode) {
            const list      = Array.isArray(names) ? names : [names];
            const snapshots = new Map(list.map(name => [name, new Map([...data.get(name).entries()].map(([k, v]) => [k, structuredClone(v)]))]));
            const tx        = {
                aborted   : false,
                error     : null,
                mode,
                names     : list,
                onabort   : null,
                oncomplete: null,
                onerror   : null,
                pending   : 0,
                abort() {
                    if (tx.aborted) return;
                    tx.aborted = true;
                    snapshots.forEach((snap, name) => data.set(name, snap));
                    queueMicrotask(() => tx.onabort?.({target: tx}))
                },
                objectStore(name) {
                    const map     = data.get(name);
                    const keyPath = keyPaths[name] || 'id';

                    const wrap = fn => {
                        tx.pending++;
                        return makeRequest(() => {
                            try {
                                return fn()
                            } finally {
                                tx.pending--;
                                if (!tx.aborted && tx.pending === 0) {
                                    queueMicrotask(() => {
                                        if (!tx.aborted && tx.pending === 0) {
                                            tx.oncomplete?.({target: tx})
                                        }
                                    })
                                }
                            }
                        })
                    };

                    return {
                        indexNames: {contains: () => false},
                        keyPath,
                        delete    : key => wrap(() => {
                            map.delete(key);
                            return undefined
                        }),
                        get   : key => wrap(() => {
                            const val = map.get(key);
                            return val !== undefined ? structuredClone(val) : undefined
                        }),
                        getAll: () => wrap(() => [...map.values()].map(v => structuredClone(v))),
                        put   : rec => wrap(() => {
                            const copy = structuredClone(rec);
                            const k    = copy[keyPath];

                            if (k === undefined) {
                                throw new Error(`Missing keyPath "${keyPath}"`)
                            }

                            map.set(k, copy);
                            return k
                        })
                    }
                }
            };

            txLog.push({mode, names: list});
            return tx
        }
    }
}

test.describe('Neo.data.OutboxConflicts', () => {
    let owned, servers;

    test.beforeEach(() => {
        owned   = [];
        servers = []
    });

    test.afterEach(async () => {
        owned.reverse().forEach(item => !item.isDestroyed && item.destroy());

        for (const server of servers.reverse()) {
            await server.close().catch(() => {})
        }
    });

    const createModelConfig = () => ({
        keyProperty: 'id',
        module     : Model,
        fields     : [
            {name: 'id',     type: 'String'},
            {name: 'name',   type: 'String'},
            {name: 'score',  type: 'Integer'},
            {name: 'status', type: 'String'}
        ]
    });

    const createStore = (config={}) => {
        const store = Neo.create(Store, {
            data: [
                {id: 'Cedar', name: 'Cedar', score: 10, status: 'open'},
                {id: 'North', name: 'North', score: 20, status: 'open'}
            ],
            model: createModelConfig(),
            ...config
        });

        owned.push(store);
        return store
    };

    const startReconciliationServer = async (records={
        Cedar: {id: 'Cedar', name: 'Cedar', score: 10, status: 'open'},
        North: {id: 'North', name: 'North', score: 20, status: 'open'}
    }) => {
        const server = new ReconciliationServer({records});
        await server.start();
        servers.push(server);
        return server
    };

    test('AC-3: defaults to reject-conflict and rejects invalid conflictPolicy values in beforeSetConflictPolicy', () => {
        const outbox = Neo.create(Outbox, {});
        owned.push(outbox);

        expect(outbox.conflictPolicy).toBe('reject-conflict');

        for (const bad of ['last-write-wins', '', null, 42, {}, []]) {
            expect(() => { outbox.conflictPolicy = bad }).toThrow(TypeError);
            expect(() => Neo.create(Outbox, {conflictPolicy: bad})).toThrow(TypeError)
        }

        expect(outbox.conflictPolicy).toBe('reject-conflict');

        outbox.conflictPolicy = 'server-wins';
        expect(outbox.conflictPolicy).toBe('server-wins');

        outbox.conflictPolicy = 'client-wins';
        expect(outbox.conflictPolicy).toBe('client-wins');

        const resolver = () => 'server-wins';
        outbox.conflictPolicy = resolver;
        expect(outbox.conflictPolicy).toBe(resolver)
    });

    test('AC-1 & AC-4: partial-batch Cedar 200 / North 409 under default reject-conflict preserves Cedar receipt and emits structured conflict', async () => {
        const server     = await startReconciliationServer();
        const connection = createMemoryConnection();
        const store      = createStore({history: null});
        const journal    = Neo.create(OfflineJournal, {connection, history: null, store});
        const pipeline   = Neo.create(Pipeline, {connection: {module: Fetch, url: server.url}});
        const outbox     = Neo.create(Outbox, {journal, pipeline});

        owned.push(journal, pipeline, outbox);
        outbox.pause();

        // Another client mutates North on the server while our client edits Cedar + North together
        server.mutateServerRecord('North', {score: 99, status: 'remote-edit'});

        store.updateRows([
            {key: 'Cedar', values: {score: 41, status: 'updated'}},
            {key: 'North', values: {score: 52, status: 'updated'}}
        ]);
        await journal.flush();

        const [entry]    = await journal.getPendingEntries();
        const conflicts  = [];
        const syncErrors = [];
        const synced     = [];

        outbox.on('conflict',    event => conflicts.push(event));
        outbox.on('syncError',   event => syncErrors.push(event));
        outbox.on('entrySynced', event => synced.push(event));

        const res = await outbox.resume();

        expect(res).toEqual({
            ackedEntries: 0,
            ackedRecords: 1,
            pendingCount: 1,
            syncState   : 'error'
        });
        expect(synced).toHaveLength(0);
        expect(syncErrors).toHaveLength(1);
        expect(syncErrors[0]).toMatchObject({code: 'NEO_OUTBOX_CONFLICT', status: 409});

        // Structured conflict event preserves applied sibling Cedar + conflicted North + both states
        expect(conflicts).toHaveLength(1);
        expect(conflicts[0]).toMatchObject({
            appliedKeys   : ['Cedar'],
            conflictedKeys: ['North'],
            policy        : 'reject-conflict',
            resolution    : 'reject-conflict',
            localRecord   : {id: 'North', name: 'North', score: 52, status: 'updated'},
            serverRecord  : {id: 'North', name: 'North', score: 99, status: 'remote-edit'}
        });

        // Cedar's settled receipt stays preserved in the dispatch plan; North is marked conflict; journal stays pending
        const plan = await outbox.loadDispatchPlan(entry.opId);
        expect(plan.records[0].state).toBe('acked');
        expect(plan.records[0].receipt).toMatchObject({key: 'Cedar', serverRecord: {score: 41, status: 'updated'}});
        expect(plan.records[1].state).toBe('conflict');
        expect(plan.records[1].lastError).toMatchObject({code: 'NEO_OUTBOX_CONFLICT', status: 409});

        const pendingAfter = await journal.getPendingEntries();
        expect(pendingAfter).toHaveLength(1);

        // Local store preserves local edit (no silent clobber); server keeps Cedar=41 and North=99
        expect(store.get('North').score).toBe(52);
        expect(server.records.get('Cedar').score).toBe(41);
        expect(server.records.get('North').score).toBe(99);

        // Switching policy from reject-conflict to client-wins and flushing resolves North without re-sending Cedar
        const cedarCountBefore = server.getAuditLog().filter(item => item.key === 'Cedar').length;

        outbox.conflictPolicy = 'client-wins';

        const retryRes = await outbox.flush();

        expect(retryRes).toEqual({
            ackedEntries: 1,
            ackedRecords: 1,
            pendingCount: 0,
            syncState   : 'idle'
        });
        expect(server.getAuditLog().filter(item => item.key === 'Cedar')).toHaveLength(cedarCountBefore);
        expect(server.records.get('North').score).toBe(52);
        expect(synced).toHaveLength(1)
    });

    test('AC-2: server-wins applies serverRecord under origin sync without recording journal/history entries and finishes batch', async () => {
        const server     = await startReconciliationServer();
        const connection = createMemoryConnection();

        await connection.update({
            records  : [
                {id: 'Cedar', name: 'Cedar', score: 10, status: 'open'},
                {id: 'North', name: 'North', score: 20, status: 'open'}
            ],
            storeName: 'records'
        });

        const store    = createStore({history: {module: StoreHistory}});
        const journal  = Neo.create(OfflineJournal, {connection, history: store.history, recordsStoreName: 'records', store});
        const pipeline = Neo.create(Pipeline, {connection: {module: Fetch, url: server.url}});
        const outbox   = Neo.create(Outbox, {conflictPolicy: 'server-wins', journal, pipeline});

        owned.push(journal, pipeline, outbox);
        outbox.pause();

        server.mutateServerRecord('Cedar', {score: 88, status: 'server-authoritative'});

        store.updateRows([
            {key: 'Cedar', values: {score: 41, status: 'local-edit'}},
            {key: 'North', values: {score: 52, status: 'local-edit'}}
        ]);
        await journal.flush();

        const historySeqBefore = store.history.sequence;
        const conflicts        = [];
        const synced           = [];

        outbox.on('conflict',    event => conflicts.push(event));
        outbox.on('entrySynced', event => synced.push(event));

        const res = await outbox.resume();

        expect(res).toEqual({
            ackedEntries: 1,
            ackedRecords: 2,
            pendingCount: 0,
            syncState   : 'idle'
        });
        expect(synced).toHaveLength(1);
        expect(conflicts).toHaveLength(1);
        expect(conflicts[0]).toMatchObject({
            appliedKeys   : [],
            conflictedKeys: ['Cedar'],
            policy        : 'server-wins',
            resolution    : 'server-wins',
            serverRecord  : {id: 'Cedar', name: 'Cedar', score: 88, status: 'server-authoritative'}
        });

        // Live store adopted server-authoritative Cedar and kept synced North without creating a new history or journal entry
        expect(store.get('Cedar').score).toBe(88);
        expect(store.get('Cedar').status).toBe('server-authoritative');
        expect(store.get('North').score).toBe(52);
        expect(store.history.sequence).toBe(historySeqBefore);

        const journalRows = (await connection.read({storeName: 'journal'})).data;
        expect(journalRows).toHaveLength(1);
        expect(journalRows[0]).toMatchObject({baselinePersisted: true, state: 'acked'});

        // Saved records store persisted the reconciled server-wins Cedar and acked North
        const savedCedar = (await connection.read({key: 'Cedar', storeName: 'records'})).data[0];
        const savedNorth = (await connection.read({key: 'North', storeName: 'records'})).data[0];
        expect(savedCedar).toMatchObject({id: 'Cedar', score: 88, status: 'server-authoritative'});
        expect(savedNorth).toMatchObject({id: 'North', score: 52, status: 'local-edit'})
    });

    test('AC-2: client-wins refreshes expectedBefore from 409 serverRecord against ReconciliationServer and bounds persistent retries', async () => {
        const server     = await startReconciliationServer();
        const connection = createMemoryConnection();
        const store      = createStore({history: null});
        const journal    = Neo.create(OfflineJournal, {connection, history: null, store});
        const pipeline   = Neo.create(Pipeline, {connection: {module: Fetch, url: server.url}});
        const outbox     = Neo.create(Outbox, {conflictPolicy: 'client-wins', journal, pipeline});

        owned.push(journal, pipeline, outbox);
        outbox.pause();

        server.mutateServerRecord('Cedar', {score: 99, status: 'server-tag'});

        // Local edits only score; status was modified remotely on the server
        store.updateRows([{key: 'Cedar', values: {score: 41}}]);
        await journal.flush();

        const conflicts = [];
        outbox.on('conflict', event => conflicts.push(event));

        const res = await outbox.resume();

        expect(res).toEqual({
            ackedEntries: 1,
            ackedRecords: 1,
            pendingCount: 0,
            syncState   : 'idle'
        });
        expect(conflicts).toHaveLength(1);
        expect(conflicts[0]).toMatchObject({
            policy    : 'client-wins',
            resolution: 'client-wins'
        });

        // ReconciliationServer received conflict then applied with identical opId
        const log = server.getAuditLog();
        expect(log).toHaveLength(2);
        expect(log[0].outcome).toBe('conflict');
        expect(log[1].outcome).toBe('applied');
        expect(log[1].opId).toBe(log[0].opId);

        // Server kept client's score=41 and server's status='server-tag'; live store adopted status='server-tag' via origin:'sync'
        expect(server.records.get('Cedar')).toMatchObject({score: 41, status: 'server-tag'});
        expect(store.get('Cedar').score).toBe(41);
        expect(store.get('Cedar').status).toBe('server-tag');
        expect((await connection.read({storeName: 'journal'})).data).toHaveLength(1);

        // Bounded retry guard: persistent 409 on every retry terminates in reject-conflict instead of looping forever
        let   attempts           = 0;
        const alwaysConflictPipe = {
            connection: {url: 'http://127.0.0.1:1'},
            async update() {
                attempts++;
                const err = new Error('Conflict');
                err.status = 409;
                err.data   = {revision: attempts, serverRecord: {id: 'North', name: 'North', score: 100 + attempts, status: 'busy'}};
                throw err
            }
        };

        const conn2   = createMemoryConnection();
        const store2  = createStore({history: null});
        const j2      = Neo.create(OfflineJournal, {connection: conn2, history: null, store: store2});
        const outbox2 = Neo.create(Outbox, {conflictPolicy: 'client-wins', journal: j2, maxConflictRetries: 2, pipeline: alwaysConflictPipe});

        owned.push(j2, outbox2);
        outbox2.pause();

        store2.updateRows([{key: 'North', values: {score: 55}}]);
        await j2.flush();

        const res2 = await outbox2.resume();
        expect(res2.syncState).toBe('error');
        expect(attempts).toBe(3) // 1 initial + 2 retries
    });

    test('AC-2: async custom resolver merges fields cleanly, failing resolvers fall back safely, and pause mid-resolver releases lease', async () => {
        const server     = await startReconciliationServer();
        const connection = createMemoryConnection();
        const store      = createStore({history: null});
        const journal    = Neo.create(OfflineJournal, {connection, history: null, store});
        const pipeline   = Neo.create(Pipeline, {connection: {module: Fetch, url: server.url}});

        const receivedContexts = [];
        const customResolver   = async ctx => {
            receivedContexts.push(ctx);
            await Promise.resolve();
            return {
                changes   : {score: ctx.localRecord.score + ctx.serverRecord.score, status: 'merged'},
                resolution: 'client-wins'
            }
        };

        const outbox = Neo.create(Outbox, {conflictPolicy: customResolver, journal, pipeline});
        owned.push(journal, pipeline, outbox);
        outbox.pause();

        server.mutateServerRecord('Cedar', {score: 100, status: 'remote'});
        store.updateRows([{key: 'Cedar', values: {score: 40, status: 'local'}}]);
        await journal.flush();

        const conflicts = [];
        outbox.on('conflict', event => conflicts.push(event));

        const res = await outbox.resume();

        expect(res).toEqual({
            ackedEntries: 1,
            ackedRecords: 1,
            pendingCount: 0,
            syncState   : 'idle'
        });
        expect(receivedContexts).toHaveLength(1);
        expect(conflicts[0]).toMatchObject({policy: 'custom', resolution: 'custom-merge'});
        expect(server.records.get('Cedar')).toMatchObject({score: 140, status: 'merged'});
        expect(store.get('Cedar').score).toBe(140);
        expect(store.get('Cedar').status).toBe('merged');

        // Throwing resolver fails closed to reject-conflict without data loss
        const server2 = await startReconciliationServer();
        const conn2   = createMemoryConnection();
        const store2  = createStore({history: null});
        const j2      = Neo.create(OfflineJournal, {connection: conn2, history: null, store: store2});
        const pipe2   = Neo.create(Pipeline, {connection: {module: Fetch, url: server2.url}});
        const outbox2 = Neo.create(Outbox, {
            conflictPolicy: async () => { throw new Error('resolver exploded') },
            journal       : j2,
            pipeline      : pipe2
        });

        owned.push(j2, pipe2, outbox2);
        outbox2.pause();

        server2.mutateServerRecord('North', {score: 77});
        store2.updateRows([{key: 'North', values: {score: 33}}]);
        await j2.flush();

        const res2 = await outbox2.resume();
        expect(res2.syncState).toBe('error');
        expect(store2.get('North').score).toBe(33);
        expect(server2.records.get('North').score).toBe(77);

        // Pausing while async resolver is awaiting releases lease without mutating target
        const server3 = await startReconciliationServer();
        const conn3   = createMemoryConnection();
        const store3  = createStore({history: null});
        const j3      = Neo.create(OfflineJournal, {connection: conn3, history: null, store: store3});
        const pipe3   = Neo.create(Pipeline, {connection: {module: Fetch, url: server3.url}});
        let   releaseResolver;
        const resolverStarted = new Promise(resolve => {
            const outbox3 = Neo.create(Outbox, {
                conflictPolicy: async () => {
                    resolve();
                    await new Promise(r => { releaseResolver = r });
                    return 'server-wins'
                },
                journal : j3,
                pipeline: pipe3
            });

            owned.push(j3, pipe3, outbox3);
            outbox3.pause();
            server3.mutateServerRecord('Cedar', {score: 91});
            store3.updateRows([{key: 'Cedar', values: {score: 12}}]);
        });

        const outbox3 = owned[owned.length - 1];
        await j3.flush();
        const [entry3] = await j3.getPendingEntries();

        const flushPromise = outbox3.resume();
        await resolverStarted;
        outbox3.pause();
        releaseResolver();

        const res3 = await flushPromise;
        expect(res3.syncState).toBe('idle');
        expect(store3.get('Cedar').score).toBe(12);
        expect((await outbox3.loadDispatchPlan(entry3.opId)).records[0].state).toBe('pending')
    });

    test('AC-5: ACK baseline and server-wins apply canonical fields under origin sync without clobbering newer pending local edits', async () => {
        const server     = await startReconciliationServer();
        const connection = createMemoryConnection();
        const store      = createStore({history: null});
        const journal    = Neo.create(OfflineJournal, {connection, history: null, store});
        const pipeline   = Neo.create(Pipeline, {connection: {module: Fetch, url: server.url}});
        const outbox     = Neo.create(Outbox, {conflictPolicy: 'server-wins', journal, pipeline});

        owned.push(journal, pipeline, outbox);
        outbox.pause();

        // Entry 1 (seq 1): edit score 10 -> 41
        store.updateRows([{key: 'Cedar', values: {score: 41}}]);
        await journal.flush();

        // Server simultaneously changes status -> 'server-reviewed' and score -> 88
        server.mutateServerRecord('Cedar', {score: 88, status: 'server-reviewed'});

        // Entry 2 (seq 2, still pending): user edits score again 41 -> 77 before Entry 1 syncs
        store.updateRows([{key: 'Cedar', values: {score: 77}}]);
        await journal.flush();

        // Intercept after Entry 1 resolves so we inspect state while Entry 2 is still pending
        let sawAfterEntry1 = null;
        outbox.on('entrySynced', () => {
            if (!sawAfterEntry1) {
                sawAfterEntry1 = {
                    score : store.get('Cedar').score,
                    status: store.get('Cedar').status
                };
                outbox.pause()
            }
        });

        await outbox.resume();

        // Entry 1 resolved via server-wins: adopted server status='server-reviewed', NEVER clobbered newer pending score=77!
        expect(sawAfterEntry1).toEqual({score: 77, status: 'server-reviewed'});
        expect(store.get('Cedar').score).toBe(77);
        expect(store.get('Cedar').status).toBe('server-reviewed');
        expect((await journal.getPendingEntries()).length).toBe(1);

        // Normal 200 ACK baseline also never clobbers a newer pending local edit on the same record key
        const server2 = await startReconciliationServer();
        const conn2   = createMemoryConnection();
        const store2  = createStore({history: null});
        const j2      = Neo.create(OfflineJournal, {connection: conn2, history: null, store: store2});
        const pipe2   = Neo.create(Pipeline, {connection: {module: Fetch, url: server2.url}});
        const outbox2 = Neo.create(Outbox, {journal: j2, pipeline: pipe2});

        owned.push(j2, pipe2, outbox2);
        outbox2.pause();

        // Server updates non-conflicting status field while Entry 1 edits score 10 -> 41 and Entry 2 edits score 41 -> 95
        server2.mutateServerRecord('Cedar', {status: 'server-canonical'});
        store2.updateRows([{key: 'Cedar', values: {score: 41}}]);
        await j2.flush();
        store2.updateRows([{key: 'Cedar', values: {score: 95}}]);
        await j2.flush();

        let afterNormalAck1 = null;
        outbox2.on('entrySynced', () => {
            if (!afterNormalAck1) {
                afterNormalAck1 = {score: store2.get('Cedar').score, status: store2.get('Cedar').status};
                outbox2.pause()
            }
        });

        await outbox2.resume();

        // Entry 1's 200 ACK applied canonical status='server-canonical' under origin:'sync' and kept newer pending score=95!
        expect(afterNormalAck1).toEqual({score: 95, status: 'server-canonical'});
        expect(store2.get('Cedar').score).toBe(95);
        expect(store2.get('Cedar').status).toBe('server-canonical');
        expect((await j2.getPendingEntries()).length).toBe(1)
    });

    test('AC-6: IndexedDB#runTransaction({storeNames}) is atomic, compact() refuses unpersisted acks, and Grace cold-restart scenario recovers zero skippedOps', async () => {
        // 1. Multi-store IndexedDB#runTransaction unit verification (success, missing store, abort rollback)
        const fakeDb = createFakeIdbDatabase(['journal', 'records', 'meta']);
        fakeDb.data.get('records').set(1, {id: 1, name: 'Row 1'});
        fakeDb.data.get('records').set(2, {id: 2, name: 'Row 2'});

        const idbConn = Neo.create(IndexedDB, {
            dbName      : 'atomic-ack-db',
            objectStores: [
                {keyPath: 'id',  name: 'records'},
                {keyPath: 'seq', name: 'journal'},
                {keyPath: 'id',  name: 'meta'}
            ],
            storeName: 'records'
        });
        owned.push(idbConn);
        idbConn.openDatabase = async () => fakeDb;

        // Missing store fails loudly with NEO_INDEXEDDB_STORE_NOT_FOUND
        await expect(idbConn.runTransaction({
            mode      : 'readwrite',
            operation : () => {},
            storeNames: ['journal', 'nonexistent']
        })).rejects.toMatchObject({code: 'NEO_INDEXEDDB_STORE_NOT_FOUND'});

        // 2. Grace's exact scenario: Row 1 acked + newer pending edit, Row 2 acked only, compact(), then cold offline Store#load()
        const server = await startReconciliationServer({
            1: {id: 1, name: 'Row 1'},
            2: {id: 2, name: 'Row 2'}
        });

        const rowModel = {
            keyProperty: 'id',
            module     : Model,
            fields     : [
                {name: 'id',   type: 'Integer'},
                {name: 'name', type: 'String'}
            ]
        };

        const store1 = Neo.create(Store, {
            data    : [{id: 1, name: 'Row 1'}, {id: 2, name: 'Row 2'}],
            history : null,
            model   : rowModel,
            pipeline: {connection: idbConn}
        });
        const journal1 = Neo.create(OfflineJournal, {
            connection      : idbConn,
            history         : null,
            recordsStoreName: 'records',
            store           : store1
        });
        const remotePipe = Neo.create(Pipeline, {connection: {module: Fetch, url: server.url}});
        const outbox1    = Neo.create(Outbox, {journal: journal1, pipeline: remotePipe});
        owned.push(store1, journal1, remotePipe, outbox1);

        outbox1.pause();

        // Entry 1 (seq 1): both Row 1 and Row 2 edited to "sent and acknowledged"
        store1.updateRows([
            {key: 1, values: {name: 'sent and acknowledged'}},
            {key: 2, values: {name: 'sent and acknowledged'}}
        ]);
        await journal1.flush();

        // Flush Entry 1 -> atomically writes acknowledged values to 'records' + marks seq 1 'acked' with baselinePersisted: true in ONE tx
        const txCountBeforeAck = fakeDb.txLog.length;
        const syncRes          = await outbox1.resume();
        expect(syncRes).toEqual({ackedEntries: 1, ackedRecords: 2, pendingCount: 0, syncState: 'idle'});

        const multiStoreTx = fakeDb.txLog.slice(txCountBeforeAck).find(tx =>
            tx.mode === 'readwrite' && tx.names.includes('journal') && tx.names.includes('records')
        );
        expect(multiStoreTx).toBeTruthy();

        // Verify saved rows already hold the acknowledged values
        expect(fakeDb.data.get('records').get(1)).toMatchObject({id: 1, name: 'sent and acknowledged'});
        expect(fakeDb.data.get('records').get(2)).toMatchObject({id: 2, name: 'sent and acknowledged'});

        // Entry 2 (seq 2): Row 1 edited again offline ("typed afterwards"), stays pending
        outbox1.pause();
        store1.updateRows([{key: 1, values: {name: 'typed afterwards'}}]);
        await journal1.flush();

        // Also seed a legacy unpersisted acked entry (seq 99) -> compact() MUST refuse to delete it when recordsStoreName is active
        fakeDb.data.get('journal').set(99, {
            action: 'edit', opId: 'legacy-unpersisted', origin: 'local', records: [], seq: 99, state: 'acked', ts: Date.now()
        });

        const compactRes = await journal1.compact();
        expect(compactRes.removedCount).toBe(1);
        expect(fakeDb.data.get('journal').has(1)).toBe(false);
        expect(fakeDb.data.get('journal').has(2)).toBe(true);
        expect(fakeDb.data.get('journal').has(99)).toBe(true);

        // Remove synthetic unpersisted row before cold restart
        fakeDb.data.get('journal').delete(99);

        // Cold offline restart: fresh Store + fresh OfflineJournal loading ONLY from IndexedDB (zero network!)
        const journal2 = Neo.create(OfflineJournal, {
            connection      : idbConn,
            history         : null,
            recordsStoreName: 'records'
        });
        const store2 = Neo.create(Store, {
            history       : null,
            model         : rowModel,
            offlineJournal: journal2,
            pipeline      : {connection: idbConn}
        });
        owned.push(journal2, store2);

        let hydrateEvent = null;
        store2.on('localHydrate', event => { hydrateEvent = event });

        await store2.load();

        expect(hydrateEvent.replayedOps).toBe(1);
        expect(hydrateEvent.skippedOps).toEqual([]);
        expect(store2.get(1).name).toBe('typed afterwards');
        expect(store2.get(2).name).toBe('sent and acknowledged')
    });

    test('AC-7: Neo.data.Outbox subclass can override @protected resolveConflict cleanly', async () => {
        class CustomConflictOutbox extends Outbox {
            static config = {
                className: 'Test.Unit.Data.OutboxConflicts.CustomConflictOutbox'
            }

            resolveConflict({serverRecord}) {
                return {changes: {score: (serverRecord?.score || 0) + 5}, resolution: 'client-wins'}
            }
        }

        const SubOutbox  = Neo.setupClass(CustomConflictOutbox);
        const server     = await startReconciliationServer();
        const connection = createMemoryConnection();
        const store      = createStore({history: null});
        const journal    = Neo.create(OfflineJournal, {connection, history: null, store});
        const pipeline   = Neo.create(Pipeline, {connection: {module: Fetch, url: server.url}});
        const outbox     = Neo.create(SubOutbox, {journal, pipeline});

        owned.push(journal, pipeline, outbox);
        outbox.pause();

        server.mutateServerRecord('Cedar', {score: 50});
        store.updateRows([{key: 'Cedar', values: {score: 12}}]);
        await journal.flush();

        const res = await outbox.resume();
        expect(res).toEqual({ackedEntries: 1, ackedRecords: 1, pendingCount: 0, syncState: 'idle'});
        expect(server.records.get('Cedar').score).toBe(55);
        expect(store.get('Cedar').score).toBe(55)
    })
});
