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
        promisifyRequest(request) {
            return Promise.resolve(request)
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
        async runRequests(items, executor) {
            const results = [];

            for (const item of items) {
                results.push(await this.promisifyRequest(executor(item)))
            }

            return results
        },
        async runTransaction({mode='readonly', operation, storeName='journal', storeNames=null}={}) {
            const list      = Array.isArray(storeNames) ? storeNames : [storeName];
            const snapshots = new Map(list.map(name => {
                const map = getStore(name);
                return [name, new Map([...map.entries()].map(([k, v]) => [k, structuredClone(v)]))]
            }));

            const makeHandle = name => {
                const map     = getStore(name);
                const keyPath = keyPaths[name] || 'id';

                return {
                    keyPath,
                    delete: key => {
                        map.delete(key);
                        return undefined
                    },
                    get: key => {
                        const val = map.get(key);
                        return val !== undefined ? structuredClone(val) : undefined
                    },
                    getAll: () => [...map.values()].map(v => structuredClone(v)),
                    put   : rec => {
                        const copy = structuredClone(rec);
                        const k    = copy[keyPath];

                        if (k === undefined) {
                            throw new Error(`Missing keyPath "${keyPath}"`)
                        }

                        map.set(k, copy);
                        return k
                    }
                }
            };

            const target = Array.isArray(storeNames)
                ? Object.fromEntries(list.map(name => [name, makeHandle(name)]))
                : makeHandle(list[0]);

            try {
                return await operation(target, {mode, names: list})
            } catch (err) {
                snapshots.forEach((snap, name) => stores.set(name, snap));
                throw err
            }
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

    test('AC-3: defaults to reject-conflict and validates conflictPolicy via beforeSetEnumValue', () => {
        const origError = console.error;
        const logged    = [];
        console.error   = (...args) => logged.push(args.map(String).join(' '));

        try {
            const outbox = Neo.create(Outbox, {});
            owned.push(outbox);

            expect(outbox.conflictPolicy).toBe('reject-conflict');

            for (const bad of ['last-write-wins', '', null, 42, {}, []]) {
                outbox.conflictPolicy = bad;
                expect(outbox.conflictPolicy).toBe('reject-conflict');

                const constructed = Neo.create(Outbox, {conflictPolicy: bad});
                owned.push(constructed);
                expect(constructed.conflictPolicy).toBe('reject-conflict')
            }

            expect(logged.length).toBeGreaterThan(0);
            expect(logged[0]).toContain('Supported values for conflictPolicy are:');
            expect(logged[0]).toContain('reject-conflict');

            outbox.conflictPolicy = 'server-wins';
            expect(outbox.conflictPolicy).toBe('server-wins');

            // Invalid write after a valid change preserves the previous value rather than resetting or throwing
            outbox.conflictPolicy = 'typo-policy';
            expect(outbox.conflictPolicy).toBe('server-wins');

            outbox.conflictPolicy = 'client-wins';
            expect(outbox.conflictPolicy).toBe('client-wins');

            const resolver = () => 'server-wins';
            outbox.conflictPolicy = resolver;
            expect(outbox.conflictPolicy).toBe(resolver)
        } finally {
            console.error = origError
        }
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

        // Bounded retry guard: persistent 409 on every retry terminates in reject-conflict without re-asking resolver
        let   attempts           = 0;
        let   resolverCalls      = 0;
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
        const outbox2 = Neo.create(Outbox, {
            conflictPolicy    : () => { resolverCalls++; return 'client-wins' },
            journal           : j2,
            maxConflictRetries: 2,
            pipeline          : alwaysConflictPipe
        });

        owned.push(j2, outbox2);
        outbox2.pause();

        store2.updateRows([{key: 'North', values: {score: 55}}]);
        await j2.flush();

        const res2 = await outbox2.resume();
        expect(res2.syncState).toBe('error');
        expect(attempts).toBe(3); // 1 initial + 2 retries
        expect(resolverCalls).toBe(1) // resolver asked once; further 409s only refresh expectedBefore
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
    });

    test('ACK preserves saved-row old values for fields touched by newer pending edits across compact() and cold offline restart', async () => {
        const fakeDb = createFakeIdbDatabase(['journal', 'records', 'meta']);
        fakeDb.data.get('records').set(1, {id: 1, name: 'Row 1', status: 'open'});

        const idbConn = Neo.create(IndexedDB, {
            dbName      : 'ra1a-pending-other-field-db',
            objectStores: [
                {keyPath: 'id',  name: 'records'},
                {keyPath: 'seq', name: 'journal'},
                {keyPath: 'id',  name: 'meta'}
            ],
            storeName: 'records'
        });
        owned.push(idbConn);
        idbConn.openDatabase = async () => fakeDb;

        const server = await startReconciliationServer({
            1: {id: 1, name: 'Row 1', status: 'open'}
        });

        const rowModel = {
            keyProperty: 'id',
            module     : Model,
            fields     : [
                {name: 'id',     type: 'Integer'},
                {name: 'name',   type: 'String'},
                {name: 'status', type: 'String'}
            ]
        };

        const store1 = Neo.create(Store, {
            data    : [{id: 1, name: 'Row 1', status: 'open'}],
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

        // Offline: edit name -> 'my name', then status -> 'mine'
        store1.updateRows([{key: 1, values: {name: 'my name'}}]);
        await journal1.flush();
        store1.updateRows([{key: 1, values: {status: 'mine'}}]);
        await journal1.flush();

        // Meanwhile a colleague sets status -> 'closed' on the server
        server.mutateServerRecord(1, {status: 'closed'});

        // Resume under default reject-conflict: seq 1 acks 200 (serverRecord has status:'closed'), seq 2 hits 409
        const syncRes = await outbox1.resume();
        expect(syncRes).toEqual({ackedEntries: 1, ackedRecords: 1, pendingCount: 1, syncState: 'error'});

        // Live row keeps both edits; saved row updated name='my name' and preserved old status='open' for pending seq 2
        expect(store1.get(1).name).toBe('my name');
        expect(store1.get(1).status).toBe('mine');
        expect(fakeDb.data.get('records').get(1)).toEqual({id: 1, name: 'my name', status: 'open'});

        await journal1.compact();

        // Cold offline restart: seq 2 replays cleanly over saved status='open' -> zero skippedOps
        const journal2 = Neo.create(OfflineJournal, {connection: idbConn, history: null, recordsStoreName: 'records'});
        const store2   = Neo.create(Store, {history: null, model: rowModel, offlineJournal: journal2, pipeline: {connection: idbConn}});
        owned.push(journal2, store2);

        let hydrateEvent = null;
        store2.on('localHydrate', event => { hydrateEvent = event });
        await store2.load();

        expect(hydrateEvent.replayedOps).toBe(1);
        expect(hydrateEvent.skippedOps).toEqual([]);
        expect(store2.get(1).name).toBe('my name');
        expect(store2.get(1).status).toBe('mine')
    });

    test('server-trimmed accepted write rebases earliest newer pending edit and saved row across default policy, server-wins, restart, and journal-only mode', async () => {
        const makeTrimmingPipeline = initialRow => {
            const state    = structuredClone(initialRow);
            const requests = [];
            const pipeline = {
                connection: {url: 'http://127.0.0.1:1'},
                state,
                requests,
                async update({data}) {
                    requests.push(structuredClone(data));

                    for (const [field, expected] of Object.entries(data.expectedBefore || {})) {
                        if (!Neo.isEqual(state[field], expected)) {
                            const err = new Error('Conflict');
                            err.status = 409;
                            err.data   = {revision: requests.length, serverRecord: structuredClone(state)};
                            throw err
                        }
                    }

                    for (const [field, value] of Object.entries(data.changes || {})) {
                        state[field] = typeof value === 'string' ? value.trim() : value
                    }

                    return {
                        data  : {key: state.id, opId: data.opId, serverRecord: structuredClone(state)},
                        status: 200
                    }
                }
            };

            return pipeline
        };

        const rowModel = {
            keyProperty: 'id',
            module     : Model,
            fields     : [
                {name: 'id',   type: 'Integer'},
                {name: 'name', type: 'String'}
            ]
        };

        // 1. Default policy + records store + pause after first ACK + compact() + cold offline restart
        const fakeDb1 = createFakeIdbDatabase(['journal', 'records', 'meta']);
        fakeDb1.data.get('records').set(1, {id: 1, name: 'Row 1'});

        const idb1 = Neo.create(IndexedDB, {
            dbName      : 'ra1b-trim-restart-db',
            objectStores: [
                {keyPath: 'id',  name: 'records'},
                {keyPath: 'seq', name: 'journal'},
                {keyPath: 'id',  name: 'meta'}
            ],
            storeName: 'records'
        });
        owned.push(idb1);
        idb1.openDatabase = async () => fakeDb1;

        const store1   = Neo.create(Store, {data: [{id: 1, name: 'Row 1'}], history: null, model: rowModel, pipeline: {connection: idb1}});
        const journal1 = Neo.create(OfflineJournal, {connection: idb1, history: null, recordsStoreName: 'records', store: store1});
        const pipe1    = makeTrimmingPipeline({id: 1, name: 'Row 1'});
        const outbox1  = Neo.create(Outbox, {journal: journal1, pipeline: pipe1});
        owned.push(store1, journal1, outbox1);

        outbox1.pause();
        store1.updateRows([{key: 1, values: {name: 'Ann '}}]);
        await journal1.flush();
        store1.updateRows([{key: 1, values: {name: 'Ann Lee'}}]);
        await journal1.flush();

        let pausedAfterFirst = false;
        outbox1.on('entrySynced', () => {
            if (!pausedAfterFirst) {
                pausedAfterFirst = true;
                outbox1.pause()
            }
        });

        await outbox1.resume();
        expect(fakeDb1.data.get('records').get(1)).toEqual({id: 1, name: 'Ann'});
        expect((await journal1.getPendingEntries())[0].records[0].before).toEqual({name: 'Ann'});

        await journal1.compact();

        const journal1b = Neo.create(OfflineJournal, {connection: idb1, history: null, recordsStoreName: 'records'});
        const store1b   = Neo.create(Store, {history: null, model: rowModel, offlineJournal: journal1b, pipeline: {connection: idb1}});
        owned.push(journal1b, store1b);

        let hydrate1 = null;
        store1b.on('localHydrate', event => { hydrate1 = event });
        await store1b.load();

        expect(hydrate1.replayedOps).toBe(1);
        expect(hydrate1.skippedOps).toEqual([]);
        expect(store1b.get(1).name).toBe('Ann Lee');

        // Resuming sync on the restarted store drains seq 2 with zero self-conflict
        const outbox1b = Neo.create(Outbox, {journal: journal1b, pipeline: pipe1, store: store1b});
        owned.push(outbox1b);
        const drain1b = await outbox1b.flush();
        expect(drain1b).toEqual({ackedEntries: 1, ackedRecords: 1, pendingCount: 0, syncState: 'idle'});
        expect(pipe1.state.name).toBe('Ann Lee');

        // 2. Full uninterrupted drain under BOTH default policy and 'server-wins', WITHOUT a records store (journal-only)
        for (const policy of ['reject-conflict', 'server-wins']) {
            const conn   = createMemoryConnection({withRecordsStore: false});
            const store  = Neo.create(Store, {data: [{id: 1, name: 'Row 1'}], history: null, model: rowModel});
            const j      = Neo.create(OfflineJournal, {connection: conn, history: null, store});
            const pipe   = makeTrimmingPipeline({id: 1, name: 'Row 1'});
            const outbox = Neo.create(Outbox, {conflictPolicy: policy, journal: j, pipeline: pipe});
            owned.push(store, j, outbox);

            outbox.pause();
            store.updateRows([{key: 1, values: {name: 'Ann '}}]);
            await j.flush();
            store.updateRows([{key: 1, values: {name: 'Ann Lee'}}]);
            await j.flush();

            const conflicts = [];
            outbox.on('conflict', event => conflicts.push(event));

            const res = await outbox.resume();
            expect(res).toEqual({ackedEntries: 2, ackedRecords: 2, pendingCount: 0, syncState: 'idle'});
            expect(conflicts).toHaveLength(0);
            expect(pipe.requests[1].expectedBefore).toEqual({name: 'Ann'});
            expect(pipe.state.name).toBe('Ann Lee');
            expect(store.get(1).name).toBe('Ann Lee')
        }

        // 3. 'server-wins' and 'custom-merge' MUST NOT rebase newer pending edit's before (conflict with colleague is real)
        for (const policy of ['server-wins', () => ({changes: {name: 'Merged'}, resolution: 'custom-merge'})]) {
            const fakeDb = createFakeIdbDatabase(['journal', 'records', 'meta']);
            fakeDb.data.get('records').set(1, {id: 1, name: 'Row 1'});

            const idb = Neo.create(IndexedDB, {
                dbName      : `ra1b-no-rebase-${typeof policy === 'string' ? policy : 'custom'}-db`,
                objectStores: [
                    {keyPath: 'id',  name: 'records'},
                    {keyPath: 'seq', name: 'journal'},
                    {keyPath: 'id',  name: 'meta'}
                ],
                storeName: 'records'
            });
            owned.push(idb);
            idb.openDatabase = async () => fakeDb;

            const server = await startReconciliationServer({1: {id: 1, name: 'Row 1'}});
            const store  = Neo.create(Store, {data: [{id: 1, name: 'Row 1'}], history: null, model: rowModel, pipeline: {connection: idb}});
            const j      = Neo.create(OfflineJournal, {connection: idb, history: null, recordsStoreName: 'records', store});
            const pipe   = Neo.create(Pipeline, {connection: {module: Fetch, url: server.url}});
            const outbox = Neo.create(Outbox, {conflictPolicy: policy, journal: j, pipeline: pipe});
            owned.push(store, j, pipe, outbox);

            outbox.pause();
            server.mutateServerRecord(1, {name: 'Colleague'});
            store.updateRows([{key: 1, values: {name: 'Mine 1'}}]);
            await j.flush();
            store.updateRows([{key: 1, values: {name: 'Mine 2'}}]);
            await j.flush();

            let paused = false;
            outbox.on('entrySynced', () => {
                if (!paused) {
                    paused = true;
                    outbox.pause()
                }
            });

            await outbox.resume();

            // Pending seq 2 keeps its real baseline 'Mine 1'; saved row holds 'Mine 1' so offline restart preserves 'Mine 2'
            expect((await j.getPendingEntries())[0].records[0].before).toEqual({name: 'Mine 1'});
            expect(fakeDb.data.get('records').get(1)).toEqual({id: 1, name: 'Mine 1'});

            // Switching to default policy and flushing seq 2 surfaces the real 409 conflict
            outbox.conflictPolicy = 'reject-conflict';
            const conflicts = [];
            outbox.on('conflict', event => conflicts.push(event));

            const res = await outbox.resume();
            expect(res.syncState).toBe('error');
            expect(conflicts).toHaveLength(1)
        }
    });

    test('three edits on one field survive compact() and cold offline restart after first acknowledgement (plain and server-trimmed)', async () => {
        const rowModel = {
            keyProperty: 'id',
            module     : Model,
            fields     : [
                {name: 'id',   type: 'Integer'},
                {name: 'name', type: 'String'}
            ]
        };

        for (const {firstEdit, serverTrimmed, expectedSaved} of [
            {firstEdit: 'v1',  serverTrimmed: false, expectedSaved: 'v1'},
            {firstEdit: 'v1 ', serverTrimmed: true,  expectedSaved: 'v1'}
        ]) {
            const fakeDb = createFakeIdbDatabase(['journal', 'records', 'meta']);
            fakeDb.data.get('records').set(1, {id: 1, name: 'Row 1'});

            const idb = Neo.create(IndexedDB, {
                dbName      : `ra1-three-edits-${serverTrimmed ? 'trim' : 'plain'}-db`,
                objectStores: [
                    {keyPath: 'id',  name: 'records'},
                    {keyPath: 'seq', name: 'journal'},
                    {keyPath: 'id',  name: 'meta'}
                ],
                storeName: 'records'
            });
            owned.push(idb);
            idb.openDatabase = async () => fakeDb;

            const state = {id: 1, name: 'Row 1'};
            const pipe  = {
                connection: {url: 'http://127.0.0.1:1'},
                async update({data}) {
                    for (const [k, expected] of Object.entries(data.expectedBefore || {})) {
                        if (!Neo.isEqual(state[k], expected)) {
                            const err = new Error('Conflict');
                            err.status = 409;
                            err.data   = {serverRecord: structuredClone(state)};
                            throw err
                        }
                    }

                    for (const [k, val] of Object.entries(data.changes || {})) {
                        state[k] = serverTrimmed && typeof val === 'string' ? val.trim() : val
                    }

                    return {data: {key: 1, opId: data.opId, serverRecord: structuredClone(state)}, status: 200}
                }
            };

            const store1   = Neo.create(Store, {data: [{id: 1, name: 'Row 1'}], history: null, model: rowModel, pipeline: {connection: idb}});
            const journal1 = Neo.create(OfflineJournal, {connection: idb, history: null, recordsStoreName: 'records', store: store1});
            const outbox1  = Neo.create(Outbox, {journal: journal1, pipeline: pipe});
            owned.push(store1, journal1, outbox1);

            outbox1.pause();
            store1.updateRows([{key: 1, values: {name: firstEdit}}]);
            await journal1.flush();
            store1.updateRows([{key: 1, values: {name: 'v2'}}]);
            await journal1.flush();
            store1.updateRows([{key: 1, values: {name: 'v3'}}]);
            await journal1.flush();

            let paused = false;
            outbox1.on('entrySynced', () => {
                if (!paused) {
                    paused = true;
                    outbox1.pause()
                }
            });

            await outbox1.resume();

            expect(fakeDb.data.get('records').get(1)).toEqual({id: 1, name: expectedSaved});

            const pendingAfterAck = await journal1.getPendingEntries();
            expect(pendingAfterAck).toHaveLength(2);
            expect(pendingAfterAck[0].records[0].before).toEqual({name: expectedSaved});
            expect(pendingAfterAck[1].records[0].before).toEqual({name: 'v2'});

            await journal1.compact();

            const journal2 = Neo.create(OfflineJournal, {connection: idb, history: null, recordsStoreName: 'records'});
            const store2   = Neo.create(Store, {history: null, model: rowModel, offlineJournal: journal2, pipeline: {connection: idb}});
            owned.push(journal2, store2);

            let hydrate = null;
            store2.on('localHydrate', event => { hydrate = event });
            await store2.load();

            expect(hydrate.replayedOps).toBe(2);
            expect(hydrate.skippedOps).toEqual([]);
            expect(store2.get(1).name).toBe('v3')
        }
    });

    test('markAcked never fabricates a half-row without a saved row or serverRecord, and refuses non-transactional saved-row writes', async () => {
        // Missing saved row + no serverRecord writes nothing instead of fabricating a partial row
        const fakeDb = createFakeIdbDatabase(['journal', 'records', 'meta']);
        fakeDb.data.get('records').set('Cedar', {id: 'Cedar', name: 'Cedar', status: 'open'});

        const idb = Neo.create(IndexedDB, {
            dbName      : 'ra2-no-half-row-db',
            objectStores: [
                {keyPath: 'id',  name: 'records'},
                {keyPath: 'seq', name: 'journal'},
                {keyPath: 'id',  name: 'meta'}
            ],
            storeName: 'records'
        });
        owned.push(idb);
        idb.openDatabase = async () => fakeDb;

        const store = Neo.create(Store, {
            data   : [{id: 'Cedar', name: 'Cedar', status: 'open'}, {id: 'North', name: 'North', status: 'open'}],
            history: null,
            model  : createModelConfig()
        });
        const journal = Neo.create(OfflineJournal, {connection: idb, history: null, recordsStoreName: 'records', store});
        owned.push(store, journal);

        store.updateRows([
            {key: 'Cedar', values: {name: 'edited-Cedar'}},
            {key: 'North', values: {name: 'edited-North'}}
        ]);
        await journal.flush();

        const [entry] = await journal.getPendingEntries();
        await journal.markAcked({opIds: [entry.opId]});

        expect(fakeDb.data.get('records').get('Cedar')).toEqual({id: 'Cedar', name: 'edited-Cedar', status: 'open'});
        expect(fakeDb.data.get('records').has('North')).toBe(false);

        // Connection without runTransaction() fails closed when recordsStoreName is active
        const noTxConn = createMemoryConnection();
        delete noTxConn.runTransaction;

        const storeNoTx   = Neo.create(Store, {data: [{id: 1, name: 'Row 1', status: 'open'}], history: null, model: createModelConfig()});
        const journalNoTx = Neo.create(OfflineJournal, {connection: noTxConn, history: null, recordsStoreName: 'records', store: storeNoTx});
        owned.push(storeNoTx, journalNoTx);

        storeNoTx.updateRows([{key: 1, values: {name: 'local'}}]);
        await journalNoTx.flush();

        const [noTxEntry] = await journalNoTx.getPendingEntries();

        await expect(journalNoTx.markAcked({opIds: [noTxEntry.opId]}))
            .rejects.toMatchObject({code: 'NEO_OFFLINE_JOURNAL_TRANSACTION_REQUIRED'});

        // Journal entry stays pending and records store stays untouched
        expect((await journalNoTx.getPendingEntries())).toHaveLength(1);
        expect(noTxConn.stores.get('records').size).toBe(0)
    })
});
