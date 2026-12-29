/**
 * @file test/playwright/unit/data/Outbox.spec.mjs
 * @summary Covers `Neo.data.Outbox` durable per-record dispatch plans, `Pipeline`/`Fetch` wire contract,
 * 3-transition `edit -> undo -> redo` fresh `requestOpId` + lost-ACK recovery, mismatched-key ACK guard,
 * applied-but-lost ACK cold-restart recovery, `leaseTimeoutMs` lease guard, offline exponential backoff,
 * `pause()`/`resume()`, terminal 4xx (`404`/`409`), `destroy()` timer cleanup, and `[mergeFrom]`
 * `pipelineConfig` customization & owned vs borrowed `pipeline` teardown.
 */

import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'OutboxTest'}});

import {createServer}       from 'node:http';
import {once}               from 'node:events';
import {json}               from 'node:stream/consumers';
import {test, expect}       from '@playwright/test';
import Neo                  from '../../../../src/Neo.mjs';
import * as core            from '../../../../src/core/_export.mjs';
import Effect               from '../../../../src/core/Effect.mjs';
import Fetch                from '../../../../src/data/connection/Fetch.mjs';
import Model                from '../../../../src/data/Model.mjs';
import OfflineJournal       from '../../../../src/data/OfflineJournal.mjs';
import Outbox               from '../../../../src/data/Outbox.mjs';
import Pipeline             from '../../../../src/data/Pipeline.mjs';
import Store                from '../../../../src/data/Store.mjs';
import StoreHistory         from '../../../../src/data/StoreHistory.mjs';
import ReconciliationServer from '../../util/ReconciliationServer.mjs';

/**
 * @summary Creates an in-memory storage backend implementing the IndexedDB connection contract
 * (`read`, `update`, `delete`, `clear`) shared across OfflineJournal and Outbox instances.
 * @returns {Object}
 */
function createMemoryConnection() {
    const stores = new Map([
        ['journal', new Map()],
        ['meta',    new Map()]
    ]);
    const keyPaths = {journal: 'seq', meta: 'id'};

    const getStore = storeName => {
        if (!stores.has(storeName)) {
            const err = new Error(`Object store "${storeName}" not found`);
            err.code = 'NEO_INDEXEDDB_STORE_NOT_FOUND';
            throw err
        }

        return stores.get(storeName)
    };

    return {
        isDestroyed: false,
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
 * @summary Starts a loopback HTTP server and returns `{close, server, url}`.
 * @param {Function} handler Request listener `(req, res) => void`
 * @returns {Promise<{close: Function, server: Object, url: String}>}
 */
async function startCustomServer(handler) {
    const server = createServer(handler);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');

    const address = server.address();

    return {
        async close() {
            const closed = once(server, 'close');
            server.close();
            server.closeAllConnections();
            await closed
        },
        server,
        url: `http://${address.address}:${address.port}`
    }
}

test.describe('Neo.data.Outbox', () => {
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

    const createStore = (config={}) => {
        const store = Neo.create(Store, {
            data: [
                {id: 'Cedar', name: 'Cedar', score: 10, status: 'open'},
                {id: 'North', name: 'North', score: 20, status: 'open'}
            ],
            model: {
                keyProperty: 'id',
                module     : Model,
                fields     : [
                    {name: 'id',     type: 'String'},
                    {name: 'name',   type: 'String'},
                    {name: 'score',  type: 'Integer'},
                    {name: 'status', type: 'String'}
                ]
            },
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

    test('drains single-record and 2-record batch via Pipeline+Fetch without query param leakage and updates reactive state', async () => {
        const server   = await startReconciliationServer();
        const requests = [];

        server.server.on('request', req => {
            requests.push({
                idempotencyKey: req.headers['idempotency-key'] || null,
                method        : req.method,
                url           : req.url
            })
        });

        const connection = createMemoryConnection();
        const store      = createStore({history: null});
        const journal    = Neo.create(OfflineJournal, {connection, history: null, store});
        const pipeline   = Neo.create(Pipeline, {
            connection: {
                module: Fetch,
                url   : `${server.url}/records/`
            }
        });
        const outbox = Neo.create(Outbox, {journal, pipeline});

        owned.push(journal, pipeline, outbox);

        const stateTrace    = [];
        const inFlightTrace = [];
        const pendingTrace  = [];
        const ackedRecords  = [];
        const syncedEntries = [];

        const stateEffect = new Effect(() => {
            stateTrace.push(outbox.syncState)
        });
        const inFlightEffect = new Effect(() => {
            inFlightTrace.push(outbox.inFlightCount)
        });
        const pendingEffect = new Effect(() => {
            pendingTrace.push(outbox.pendingCount)
        });

        owned.push(stateEffect, inFlightEffect, pendingEffect);

        outbox.on('recordAcked', data => ackedRecords.push(data));
        outbox.on('entrySynced', data => syncedEntries.push(data));

        outbox.pause();

        // 1. Single-record edit
        store.get('Cedar').score = 15;
        await journal.flush();
        expect(outbox.pendingCount).toBe(1);

        const singleResult = await outbox.resume();
        expect(singleResult).toEqual({
            ackedEntries: 1,
            ackedRecords: 1,
            pendingCount: 0,
            syncState   : 'idle'
        });
        expect(server.appliedOpCount).toBe(1);

        // 2. 2-record batch (Cedar + North)
        outbox.pause();
        store.updateRows([
            {key: 'Cedar', values: {score: 16, status: 'active'}},
            {key: 'North', values: {score: 26, status: 'active'}}
        ]);
        await journal.flush();
        expect(outbox.pendingCount).toBe(1);

        const batchResult = await outbox.resume();
        expect(batchResult).toEqual({
            ackedEntries: 1,
            ackedRecords: 2,
            pendingCount: 0,
            syncState   : 'idle'
        });

        // Verify exact PATCH /records/:key wire contract with ZERO ?method=PATCH or query leakage
        expect(requests.map(r => `${r.method} ${r.url}`)).toEqual([
            'PATCH /records/Cedar',
            'PATCH /records/Cedar',
            'PATCH /records/North'
        ]);
        requests.forEach(r => {
            expect(r.url).not.toContain('?');
            expect(r.idempotencyKey).toBeTruthy()
        });

        // 3 applied writes total (1 single + 2 batch), all distinct requestOpIds
        expect(server.appliedOpCount).toBe(3);
        expect(ackedRecords).toHaveLength(3);
        expect(new Set(ackedRecords.map(r => r.requestOpId)).size).toBe(3);
        expect(syncedEntries).toHaveLength(2);
        expect(syncedEntries[1].receipts).toHaveLength(2);

        // Reactive transitions observed
        expect(stateTrace).toContain('idle');
        expect(stateTrace).toContain('syncing');
        expect(stateTrace.at(-1)).toBe('idle');
        expect(inFlightTrace).toContain(1);
        expect(inFlightTrace.at(-1)).toBe(0);
        expect(pendingTrace).toContain(1);
        expect(pendingTrace.at(-1)).toBe(0);

        // Settled dispatch plans are deleted from meta store
        const remainingPlans = [...connection.stores.get('meta').keys()].filter(k => String(k).startsWith('outbox:'));
        expect(remainingPlans).toEqual([]);

        // URL normalization helper covers trailing slashes, /records suffix, and missing url
        const emptyPipeline = Neo.create(Pipeline, {connection: {module: Fetch}});
        const urlProbe      = Neo.create(Outbox, {pipeline: emptyPipeline});
        owned.push(emptyPipeline, urlProbe);

        expect(urlProbe.buildRecordRequest({entry: {opId: 'e1'}, record: {after: {a: 1}, before: {}, key: 'a/b'}, requestOpId: 'op-1'})).toEqual({
            data   : {changes: {a: 1}, expectedBefore: {}, opId: 'op-1'},
            headers: {'Idempotency-Key': 'op-1'},
            url    : '/records/a%2Fb'
        })
    });

    test('3-transition edit -> undo -> redo mints fresh requestOpIds per transition and recovers lost ACKs (2 -> 4 -> 6)', async () => {
        const server     = await startReconciliationServer();
        const connection = createMemoryConnection();
        const store      = createStore({history: {module: StoreHistory}});
        const journal    = Neo.create(OfflineJournal, {connection, history: store.history, store});
        const pipeline   = Neo.create(Pipeline, {
            connection: {
                module: Fetch,
                url   : server.url
            }
        });
        const outbox = Neo.create(Outbox, {
            baseDelayMs: 60000,
            journal,
            pipeline
        });

        owned.push(journal, pipeline, outbox);

        // Pause auto-flush so each transition's drop + retry is stepped deterministically
        outbox.pause();

        let dropOnCedarAck = true;

        outbox.on('recordAcked', ({record}) => {
            if (dropOnCedarAck && record.key === 'Cedar') {
                server.injectNextAckDrop()
            }
        });

        const readServerRecords = async () => {
            const res = await fetch(`${server.url}/records`);
            return res.json()
        };

        const assertServerMatchesStore = async () => {
            const snapshot = await readServerRecords();

            for (const key of ['Cedar', 'North']) {
                const row = store.get(key);
                expect(snapshot.records[key]).toEqual({
                    id    : row.id,
                    name  : row.name,
                    score : row.score,
                    status: row.status
                })
            }

            return snapshot
        };

        // Transition 1: edit (Cedar + North)
        store.updateRows([
            {key: 'Cedar', values: {score: 11, status: 'edited'}},
            {key: 'North', values: {score: 21, status: 'edited'}}
        ]);
        await journal.flush();

        // First flush: Cedar ACKs, North applies on server & loses ACK
        const editFirst = await outbox.resume();
        expect(editFirst).toEqual({
            ackedEntries: 0,
            ackedRecords: 1,
            pendingCount: 1,
            syncState   : 'offline'
        });
        expect(server.appliedOpCount).toBe(2);

        // Retry flush: skips Cedar, resends North with persisted requestOpId -> settles
        const editRetry = await outbox.flush();
        expect(editRetry).toEqual({
            ackedEntries: 1,
            ackedRecords: 1,
            pendingCount: 0,
            syncState   : 'idle'
        });
        const afterEdit = await assertServerMatchesStore();
        expect(afterEdit.appliedOpCount).toBe(2);

        // Transition 2: undo (Cedar + North inverted back to 10/20, open)
        outbox.pause();
        expect(store.history.undo()).toEqual({status: 'committed'});
        await journal.flush();

        const undoFirst = await outbox.resume();
        expect(undoFirst).toEqual({
            ackedEntries: 0,
            ackedRecords: 1,
            pendingCount: 1,
            syncState   : 'offline'
        });
        expect(server.appliedOpCount).toBe(4);

        const undoRetry = await outbox.flush();
        expect(undoRetry).toEqual({
            ackedEntries: 1,
            ackedRecords: 1,
            pendingCount: 0,
            syncState   : 'idle'
        });
        const afterUndo = await assertServerMatchesStore();
        expect(afterUndo.appliedOpCount).toBe(4);

        // Transition 3: redo (Cedar + North re-applied to 11/21, edited)
        outbox.pause();
        expect(store.history.redo()).toEqual({status: 'committed'});
        await journal.flush();

        const redoFirst = await outbox.resume();
        expect(redoFirst).toEqual({
            ackedEntries: 0,
            ackedRecords: 1,
            pendingCount: 1,
            syncState   : 'offline'
        });
        expect(server.appliedOpCount).toBe(6);

        const redoRetry = await outbox.flush();
        expect(redoRetry).toEqual({
            ackedEntries: 1,
            ackedRecords: 1,
            pendingCount: 0,
            syncState   : 'idle'
        });
        const afterRedo = await assertServerMatchesStore();
        expect(afterRedo.appliedOpCount).toBe(6);

        // Verify audit log: 6 unique applied opIds + 3 duplicate retries matching the 3 dropped North ACKs
        const log        = server.getAuditLog();
        const applied    = log.filter(item => item.outcome === 'applied');
        const duplicates = log.filter(item => item.outcome === 'duplicate');
        const dropped    = log.filter(item => item.ackDropped);

        expect(applied).toHaveLength(6);
        expect(new Set(applied.map(item => item.opId)).size).toBe(6);
        expect(dropped).toHaveLength(3);
        expect(duplicates).toHaveLength(3);
        expect(duplicates.map(item => item.opId)).toEqual(dropped.map(item => item.opId));
        expect(duplicates.map(item => item.key)).toEqual(['North', 'North', 'North'])
    });

    test('rejects 200 ACK with mismatched key or wrong opId and never marks record or batch acked', async () => {
        let mode = 'wrong-key';

        const badServer = await startCustomServer(async (req, res) => {
            const body = await json(req);
            const key  = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname.replace(/^\/records\//, ''));

            let responseBody;

            if (mode === 'wrong-key') {
                // Always returns key: 'Cedar' even when PATCH /records/North was dispatched
                responseBody = {key: 'Cedar', opId: body.opId, revision: 1, serverRecord: {id: 'Cedar'}}
            } else {
                // Correct key, wrong opId
                responseBody = {key, opId: `${body.opId}-corrupted`, revision: 1, serverRecord: {id: key}}
            }

            res.writeHead(200, {'Content-Type': 'application/json'});
            res.end(JSON.stringify(responseBody))
        });

        servers.push(badServer);

        const connection = createMemoryConnection();
        const store      = createStore({history: null});
        const journal    = Neo.create(OfflineJournal, {connection, history: null, store});
        const pipeline   = Neo.create(Pipeline, {
            connection: {
                module: Fetch,
                url   : badServer.url
            }
        });
        const outbox     = Neo.create(Outbox, {journal, pipeline});
        const syncErrors = [];

        owned.push(journal, pipeline, outbox);
        outbox.on('syncError', data => syncErrors.push(data));
        outbox.pause();

        store.updateRows([
            {key: 'Cedar', values: {score: 12}},
            {key: 'North', values: {score: 22}}
        ]);
        await journal.flush();

        const [pendingEntry] = await journal.getPendingEntries();
        const result         = await outbox.resume();

        expect(result).toEqual({
            ackedEntries: 0,
            ackedRecords: 1,
            pendingCount: 1,
            syncState   : 'error'
        });
        expect(outbox.syncState).toBe('error');
        expect(syncErrors).toHaveLength(1);
        expect(syncErrors[0]).toMatchObject({
            code  : 'NEO_OUTBOX_ACK_MISMATCH',
            status: 200
        });
        expect(syncErrors[0].record.key).toBe('North');

        // Journal entry must remain pending; persisted plan has Cedar acked and North failed (NOT acked)
        expect((await journal.getPendingEntries()).map(e => e.opId)).toEqual([pendingEntry.opId]);
        const plan = await outbox.loadDispatchPlan(pendingEntry.opId);
        expect(plan.records[0].state).toBe('acked');
        expect(plan.records[1].state).toBe('failed');
        expect(plan.records[1].lastError.code).toBe('NEO_OUTBOX_ACK_MISMATCH');

        // Also verify mismatched opId with matching key is rejected
        mode = 'wrong-opid';
        const conn2    = createMemoryConnection();
        const store2   = createStore({history: null});
        const journal2 = Neo.create(OfflineJournal, {connection: conn2, history: null, store: store2});
        const outbox2  = Neo.create(Outbox, {journal: journal2, pipeline});
        const errors2  = [];

        owned.push(journal2, outbox2);
        outbox2.on('syncError', data => errors2.push(data));
        outbox2.pause();

        store2.get('Cedar').score = 99;
        await journal2.flush();

        const res2 = await outbox2.resume();
        expect(res2.syncState).toBe('error');
        expect(res2.ackedRecords).toBe(0);
        expect(errors2).toHaveLength(1);
        expect(errors2[0].code).toBe('NEO_OUTBOX_ACK_MISMATCH');
        expect(await journal2.getPendingEntries()).toHaveLength(1)
    });

    test('recovers applied-but-lost ACK across cold restart without resending already-acked records', async () => {
        const server     = await startReconciliationServer();
        const connection = createMemoryConnection();
        const store1     = createStore({history: null});
        const journal1   = Neo.create(OfflineJournal, {connection, history: null, store: store1});
        const pipeline1  = Neo.create(Pipeline, {
            connection: {
                module: Fetch,
                url   : server.url
            }
        });
        const outbox1 = Neo.create(Outbox, {
            baseDelayMs: 60000,
            journal    : journal1,
            pipeline   : pipeline1
        });

        owned.push(journal1, pipeline1, outbox1);
        outbox1.pause();

        outbox1.on('recordAcked', ({record}) => {
            if (record.key === 'Cedar') {
                server.injectNextAckDrop()
            }
        });

        store1.updateRows([
            {key: 'Cedar', values: {score: 41}},
            {key: 'North', values: {score: 52}}
        ]);
        await journal1.flush();

        const [entry] = await journal1.getPendingEntries();
        const phase1  = await outbox1.resume();

        expect(phase1).toEqual({
            ackedEntries: 0,
            ackedRecords: 1,
            pendingCount: 1,
            syncState   : 'offline'
        });
        expect(server.appliedOpCount).toBe(2);

        const persistedPlan = await outbox1.loadDispatchPlan(entry.opId);
        expect(persistedPlan.records[0].state).toBe('acked');
        expect(persistedPlan.records[1].state).toBe('inFlight');
        expect(persistedPlan.records[1].leaseAt).toBe(0);

        const northOpId = persistedPlan.records[1].requestOpId;

        // Cold restart: destroy outbox1 and journal1 completely
        outbox1.destroy();
        journal1.destroy();
        pipeline1.destroy();

        const journal2  = Neo.create(OfflineJournal, {connection});
        const pipeline2 = Neo.create(Pipeline, {
            connection: {
                module: Fetch,
                url   : server.url
            }
        });
        const outbox2   = Neo.create(Outbox, {journal: journal2, pipeline: pipeline2});
        const phase2Log = [];

        owned.push(journal2, pipeline2, outbox2);
        outbox2.on('recordAcked', data => phase2Log.push({key: data.record.key, requestOpId: data.requestOpId}));

        const auditBeforeRestart = server.getAuditLog().length;
        const phase2             = await outbox2.flush();

        expect(phase2).toEqual({
            ackedEntries: 1,
            ackedRecords: 1,
            pendingCount: 0,
            syncState   : 'idle'
        });

        // Cedar received ZERO extra sends on outbox2; ONLY North was resent with exact persisted requestOpId
        const restartRequests = server.getAuditLog().slice(auditBeforeRestart);
        expect(restartRequests).toHaveLength(1);
        expect(restartRequests[0]).toMatchObject({
            ackDropped: false,
            key       : 'North',
            opId      : northOpId,
            outcome   : 'duplicate'
        });
        expect(phase2Log).toEqual([{key: 'North', requestOpId: northOpId}]);
        expect(server.appliedOpCount).toBe(2);
        expect(journal2.pendingCount).toBe(0);
        expect(await outbox2.loadDispatchPlan(entry.opId)).toBeNull()
    });

    test('respects active in-flight leaseTimeoutMs and steals expired leases with identical requestOpId', async () => {
        const server     = await startReconciliationServer();
        const connection = createMemoryConnection();
        const store      = createStore({history: null});
        const journal    = Neo.create(OfflineJournal, {connection, history: null, store});
        const pipeline   = Neo.create(Pipeline, {
            connection: {
                module: Fetch,
                url   : server.url
            }
        });
        const outbox = Neo.create(Outbox, {
            journal,
            leaseTimeoutMs: 5000,
            pipeline
        });

        owned.push(journal, pipeline, outbox);
        outbox.pause();

        store.get('Cedar').score = 77;
        await journal.flush();

        const [entry]      = await journal.getPendingEntries();
        const leasedOpId   = `${entry.opId}:r0:leased-uuid`;
        const scheduledMs  = [];
        const origSchedule = outbox.scheduleRetry.bind(outbox);

        outbox.scheduleRetry = delayMs => {
            scheduledMs.push(delayMs);
            return origSchedule(delayMs)
        };

        // Seed a fresh inFlight lease (simulating another live worker currently dispatching)
        await outbox.saveDispatchPlan({
            entryOpId: entry.opId,
            entrySeq : entry.seq,
            id       : outbox.getPlanId(entry.opId),
            records  : [{
                ackedAt     : null,
                attemptCount: 1,
                index       : 0,
                key         : 'Cedar',
                lastError   : null,
                leaseAt     : Date.now(),
                receipt     : null,
                requestOpId : leasedOpId,
                state       : 'inFlight'
            }],
            updatedAt: Date.now()
        });

        const freshAttempt = await outbox.resume();
        expect(freshAttempt).toEqual({
            ackedEntries: 0,
            ackedRecords: 0,
            pendingCount: 1,
            syncState   : 'idle'
        });
        expect(server.getAuditLog()).toHaveLength(0);
        expect(scheduledMs).toHaveLength(1);
        expect(scheduledMs[0]).toBeGreaterThan(0);
        expect(scheduledMs[0]).toBeLessThanOrEqual(5000);

        // Expire the lease -> next flush recovers immediately using the EXACT persisted requestOpId
        const plan = await outbox.loadDispatchPlan(entry.opId);
        plan.records[0].leaseAt = Date.now() - 6000;
        await outbox.saveDispatchPlan(plan);

        const recovered = await outbox.flush();
        expect(recovered).toEqual({
            ackedEntries: 1,
            ackedRecords: 1,
            pendingCount: 0,
            syncState   : 'idle'
        });
        expect(server.getAuditLog()).toHaveLength(1);
        expect(server.getAuditLog()[0]).toMatchObject({
            key    : 'Cedar',
            opId   : leasedOpId,
            outcome: 'applied'
        })
    });

    test('handles unreachable server with bounded backoff, pause/resume, terminal 404/409 errors, and destroy timer cancellation', async () => {
        // Reserve and immediately close a loopback port to guarantee an unreachable endpoint
        const dead    = await startCustomServer((req, res) => res.end());
        const deadUrl = dead.url;
        await dead.close();

        const connection = createMemoryConnection();
        const store      = createStore({history: null});
        const journal    = Neo.create(OfflineJournal, {connection, history: null, store});
        const deadPipe   = Neo.create(Pipeline, {connection: {module: Fetch, url: deadUrl}});
        const outbox     = Neo.create(Outbox, {
            baseDelayMs: 25,
            journal,
            maxDelayMs : 70,
            pipeline   : deadPipe
        });

        owned.push(journal, deadPipe, outbox);
        outbox.pause();

        const scheduledDelays = [];
        outbox.scheduleRetry = delayMs => {
            scheduledDelays.push(delayMs)
        };

        store.get('Cedar').score = 31;
        await journal.flush();

        // 4 consecutive offline attempts -> bounded exponential backoff: 25, 50, 70, 70
        await outbox.resume();
        await outbox.flush();
        await outbox.flush();
        await outbox.flush();

        expect(outbox.syncState).toBe('offline');
        expect(outbox.pendingCount).toBe(1);
        expect(await journal.getPendingEntries()).toHaveLength(1);
        expect(scheduledDelays).toEqual([25, 50, 70, 70]);

        // Pause prevents auto-flush on new entryPersisted, resume drains once server is live
        const liveServer = await startReconciliationServer();
        const livePipe   = Neo.create(Pipeline, {connection: {module: Fetch, url: liveServer.url}});
        owned.push(livePipe);

        outbox.pause();
        outbox.pipeline = livePipe;
        store.get('North').score = 32;
        await journal.flush();
        expect(outbox.pendingCount).toBe(2);
        expect(liveServer.appliedOpCount).toBe(0);

        const resumed = await outbox.resume();
        expect(resumed).toEqual({
            ackedEntries: 2,
            ackedRecords: 2,
            pendingCount: 0,
            syncState   : 'idle'
        });
        expect(liveServer.appliedOpCount).toBe(2);

        // Terminal 409 conflict stops advancing past entry 1 and schedules zero retries
        liveServer.mutateServerRecord('Cedar', {score: 999});

        const syncErrors = [];
        outbox.on('syncError', data => syncErrors.push(data));
        outbox.pause();
        scheduledDelays.length = 0;

        store.get('Cedar').score = 40;
        store.get('North').score = 45;
        await journal.flush();

        const conflictResult = await outbox.resume();
        expect(conflictResult).toEqual({
            ackedEntries: 0,
            ackedRecords: 0,
            pendingCount: 2,
            syncState   : 'error'
        });
        expect(syncErrors).toHaveLength(1);
        expect(syncErrors[0]).toMatchObject({
            code  : 'NEO_OUTBOX_CONFLICT',
            status: 409
        });
        expect(syncErrors[0].error.data.serverRecord.score).toBe(999);
        expect(scheduledDelays).toEqual([]);
        // Entry 2 (North) must NOT have been dispatched while head-of-line entry 1 is in conflict
        expect(liveServer.appliedOpCount).toBe(2);

        // Terminal 404 (missing record key) emits NEO_OUTBOX_TERMINAL_ERROR without retry
        const conn404  = createMemoryConnection();
        const store404 = createStore({
            data   : [{id: 'Unknown', name: 'Unknown', score: 1, status: 'open'}],
            history: null
        });
        const journal404 = Neo.create(OfflineJournal, {connection: conn404, history: null, store: store404});
        const outbox404  = Neo.create(Outbox, {journal: journal404, pipeline: livePipe});
        const errors404  = [];

        owned.push(journal404, outbox404);
        outbox404.on('syncError', data => errors404.push(data));
        outbox404.pause();

        store404.get('Unknown').score = 2;
        await journal404.flush();

        const res404 = await outbox404.resume();
        expect(res404.syncState).toBe('error');
        expect(errors404).toHaveLength(1);
        expect(errors404[0]).toMatchObject({
            code  : 'NEO_OUTBOX_TERMINAL_ERROR',
            status: 404
        });

        // destroy() cancels pending retry timer so no late flush fires after teardown
        const connDestroy    = createMemoryConnection();
        const storeDestroy   = createStore({history: null});
        const journalDestroy = Neo.create(OfflineJournal, {connection: connDestroy, history: null, store: storeDestroy});
        const outboxDestroy  = Neo.create(Outbox, {
            baseDelayMs: 30,
            journal    : journalDestroy,
            maxDelayMs : 60,
            pipeline   : deadPipe
        });

        owned.push(journalDestroy, outboxDestroy);
        outboxDestroy.pause();

        let   timerFiredAfterDestroy = false;
        const origOnRetryTimer       = outboxDestroy.onRetryTimer.bind(outboxDestroy);

        outboxDestroy.onRetryTimer = () => {
            timerFiredAfterDestroy = true;
            return origOnRetryTimer()
        };

        storeDestroy.get('Cedar').score = 88;
        await journalDestroy.flush();
        await outboxDestroy.resume();
        expect(outboxDestroy.syncState).toBe('offline');

        outboxDestroy.destroy();

        await new Promise(resolve => setTimeout(resolve, 80));
        expect(timerFiredAfterDestroy).toBe(false)
    });

    test('supports [mergeFrom] pipelineConfig subclass customization and owned vs borrowed pipeline teardown', () => {
        class CustomOutbox extends Outbox {
            static config = {
                className     : 'Test.Outbox.Custom',
                pipelineConfig: {
                    connection: {
                        module: Fetch,
                        url   : 'http://127.0.0.1:9101'
                    }
                }
            }
        }

        Neo.setupClass(CustomOutbox);

        // Subclass default constructs owned Pipeline merged with pipelineConfig
        const subDefault = Neo.create(CustomOutbox);
        owned.push(subDefault);

        expect(subDefault.pipeline).toBeInstanceOf(Pipeline);
        expect(subDefault.pipeline.connection).toBeInstanceOf(Fetch);
        expect(subDefault.pipeline.connection.url).toBe('http://127.0.0.1:9101');

        const ownedPipeline = subDefault.pipeline;
        subDefault.destroy();
        expect(ownedPipeline.isDestroyed).toBe(true);

        // Instance pipeline config deep-merges on top of subclass pipelineConfig
        const subOverride = Neo.create(CustomOutbox, {
            pipeline: {
                connection: {
                    url: 'http://127.0.0.1:9202'
                }
            }
        });
        owned.push(subOverride);

        expect(subOverride.pipeline).toBeInstanceOf(Pipeline);
        expect(subOverride.pipeline.connection).toBeInstanceOf(Fetch);
        expect(subOverride.pipeline.connection.url).toBe('http://127.0.0.1:9202');

        // Replacing an owned pipeline destroys the old owned pipeline
        const firstOwned = subOverride.pipeline;
        const borrowed   = Neo.create(Pipeline, {connection: {module: Fetch, url: 'http://127.0.0.1:9303'}});
        owned.push(borrowed);

        subOverride.pipeline = borrowed;
        expect(firstOwned.isDestroyed).toBe(true);
        expect(Boolean(borrowed.isDestroyed)).toBe(false);

        // Destroying Outbox preserves borrowed Pipeline
        subOverride.destroy();
        expect(Boolean(borrowed.isDestroyed)).toBe(false);

        // Explicit pipeline: null disables auto-construction even when subclass defines pipelineConfig
        const subDisabled = Neo.create(CustomOutbox, {pipeline: null});
        owned.push(subDisabled);
        expect(subDisabled.pipeline).toBeNull()
    });

    test('enforces persistence-before-send ordering, coalesces concurrent flush(), auto-flushes on entryPersisted, and recovers via real retry timer', async () => {
        const server     = await startReconciliationServer();
        const connection = createMemoryConnection();
        const store      = createStore({history: null});
        const journal    = Neo.create(OfflineJournal, {connection, history: null, store});
        const pipeline   = Neo.create(Pipeline, {
            connection: {
                module: Fetch,
                url   : server.url
            }
        });
        const outbox = Neo.create(Outbox, {
            baseDelayMs: 20,
            journal,
            maxDelayMs : 40,
            pipeline
        });

        owned.push(journal, pipeline, outbox);

        // 1. Verify persistence-before-send: plan MUST already be persisted as inFlight when dispatchRecord runs
        const persistedSnapshots = [];
        const origDispatch       = outbox.dispatchRecord.bind(outbox);

        outbox.dispatchRecord = async ctx => {
            const persisted = await outbox.loadDispatchPlan(ctx.entry.opId);
            const member    = persisted?.records?.find(r => r.requestOpId === ctx.requestOpId);
            persistedSnapshots.push({
                attemptCount: member?.attemptCount,
                leaseAt     : member?.leaseAt,
                requestOpId : member?.requestOpId,
                state       : member?.state
            });
            return origDispatch(ctx)
        };

        // Live unpaused auto-flush triggered by journal entryPersisted (with lost ACK recovered automatically by real retry timer!)
        server.injectNextAckDrop();

        const syncedPromise = new Promise(resolve => {
            outbox.on('entrySynced', data => resolve(data))
        });

        store.get('Cedar').score = 61;

        const synced = await syncedPromise;
        await outbox.flush();
        expect(synced.entry.records[0].after.score).toBe(61);
        expect(persistedSnapshots.length).toBe(2);
        persistedSnapshots.forEach(snap => {
            expect(snap.state).toBe('inFlight');
            expect(snap.leaseAt).toBeGreaterThan(0);
            expect(snap.requestOpId).toBeTruthy()
        });
        expect(persistedSnapshots[0].attemptCount).toBe(1);
        expect(persistedSnapshots[1].attemptCount).toBe(2);
        expect(persistedSnapshots[0].requestOpId).toBe(persistedSnapshots[1].requestOpId);
        expect(server.appliedOpCount).toBe(1);
        expect(outbox.syncState).toBe('idle');
        expect(outbox.pendingCount).toBe(0);

        // 2. Concurrent flush() calls coalesce without duplicate sends and pick up mid-flush additions
        outbox.pause();
        store.get('Cedar').score = 62;
        await journal.flush();

        let injectedMidFlush = false;
        outbox.on('recordAcked', () => {
            if (!injectedMidFlush) {
                injectedMidFlush = true;
                store.get('North').score = 72
            }
        });

        const [f1, f2] = await Promise.all([outbox.resume(), outbox.flush()]);
        await journal.flush();
        await outbox.flush();

        expect(f1.syncState).toBe('idle');
        expect(f2.syncState).toBe('idle');
        expect(server.appliedOpCount).toBe(3);
        expect(outbox.pendingCount).toBe(0)
    });

    test('validates timing configs, supports custom outboxStoreName, and detaches listeners cleanly on journal rebind', async () => {
        const server = await startReconciliationServer();
        const connA  = createMemoryConnection();
        connA.stores.set('customPlans', new Map());

        const connB    = createMemoryConnection();
        const storeA   = createStore({history: null});
        const storeB   = createStore({history: null});
        const journalA = Neo.create(OfflineJournal, {connection: connA, history: null, store: storeA});
        const journalB = Neo.create(OfflineJournal, {connection: connB, history: null, store: storeB});
        const pipeline = Neo.create(Pipeline, {connection: {module: Fetch, url: server.url}});
        const outbox   = Neo.create(Outbox, {
            baseDelayMs    : -10,
            journal        : journalA,
            leaseTimeoutMs : 0,
            maxDelayMs     : NaN,
            outboxStoreName: 'customPlans',
            pipeline
        });

        owned.push(journalA, journalB, pipeline, outbox);

        // Timing configs clamped/validated to positive finite numbers
        expect(outbox.baseDelayMs).toBe(1);
        expect(outbox.leaseTimeoutMs).toBe(1);
        expect(outbox.maxDelayMs).toBe(30000);

        // Invalid subsequent assignment preserves prior valid value
        outbox.baseDelayMs = 250;
        outbox.baseDelayMs = Number.NaN;
        expect(outbox.baseDelayMs).toBe(250);

        // Custom outboxStoreName holds dispatch plans without touching meta
        outbox.pause();
        storeA.get('Cedar').score = 81;
        await journalA.flush();
        server.injectNextAckDrop();
        await outbox.resume();

        expect(connA.stores.get('customPlans').size).toBe(1);
        expect([...connA.stores.get('meta').keys()].filter(k => String(k).startsWith('outbox:'))).toEqual([]);

        // Rebind journal to journalB -> journalA listeners detached, outbox tracks journalB only
        outbox.outboxStoreName = null;
        outbox.pause();
        outbox.journal = journalB;
        expect(outbox.syncState).toBe('idle');
        expect(outbox.pendingCount).toBe(0);

        // Editing storeA must NOT update outbox.pendingCount after detach
        storeA.get('North').score = 91;
        await journalA.flush();
        expect(outbox.pendingCount).toBe(0);

        // Editing storeB updates outbox.pendingCount and drains cleanly
        storeB.get('North').score = 92;
        await journalB.flush();
        expect(outbox.pendingCount).toBe(1);

        const resB = await outbox.resume();
        expect(resB).toEqual({
            ackedEntries: 1,
            ackedRecords: 1,
            pendingCount: 0,
            syncState   : 'idle'
        })
    });

    test('RA-1: stale completion or stale error after lease takeover never overwrites a newer receipt or emits spurious events', async () => {
        const connection = createMemoryConnection();
        const store      = createStore({history: null});
        const journalA   = Neo.create(OfflineJournal, {connection, history: null, store});
        const journalB   = Neo.create(OfflineJournal, {connection});
        const pipeStub   = {connection: {url: 'http://127.0.0.1:0'}, isDestroyed: false, async update() { return {} }};

        const outboxA = Neo.create(Outbox, {journal: journalA, leaseTimeoutMs: 20, pipeline: pipeStub});
        const outboxB = Neo.create(Outbox, {journal: journalB, leaseTimeoutMs: 20, pipeline: pipeStub});

        owned.push(journalA, journalB, outboxA, outboxB);
        outboxA.pause();
        outboxB.pause();

        store.updateRows([
            {key: 'Cedar', values: {score: 41}},
            {key: 'North', values: {score: 52}}
        ]);
        await journalA.flush();

        const [entry] = await journalA.getPendingEntries();

        // Outbox A claims Cedar and stalls in-flight
        let releaseStaleA;
        let staleAClaimedResolve;
        const staleAClaimed = new Promise(resolve => { staleAClaimedResolve = resolve });
        let   capturedOpId  = null;

        outboxA.dispatchRecord = async ({requestOpId}) => {
            capturedOpId = requestOpId;
            staleAClaimedResolve();
            return new Promise(resolve => { releaseStaleA = resolve })
        };

        const aEvents = {acked: [], errors: [], synced: []};
        outboxA.on('recordAcked', e => aEvents.acked.push(e));
        outboxA.on('entrySynced', e => aEvents.synced.push(e));
        outboxA.on('syncError',   e => aEvents.errors.push(e));

        const flushAPromise = outboxA.resume();
        await staleAClaimed;

        // Wait for A's 20ms lease to expire
        await new Promise(resolve => setTimeout(resolve, 35));

        // Outbox B steals the expired lease, dispatches with identical opId, commits fresh receipt, then pauses before North
        let bDispatchedOpId = null;

        outboxB.dispatchRecord = async ({record, requestOpId}) => {
            bDispatchedOpId = requestOpId;
            return {data: {key: record.key, opId: requestOpId, revision: 1, tag: 'fresh-owner'}}
        };
        outboxB.on('recordAcked', ({record}) => {
            if (record.key === 'Cedar') outboxB.pause()
        });

        const resB = await outboxB.resume();
        expect(resB.ackedRecords).toBe(1);
        expect(bDispatchedOpId).toBe(capturedOpId);

        // Now resolve stale A with a conflicting stale receipt -> MUST be rejected by CAS without overwriting B's receipt!
        releaseStaleA({data: {key: 'Cedar', opId: capturedOpId, revision: 999, tag: 'stale-overwrite'}});

        const resA = await flushAPromise;
        expect(resA.syncState).toBe('idle');
        expect(aEvents.acked).toHaveLength(0);
        expect(aEvents.synced).toHaveLength(0);
        expect(aEvents.errors).toHaveLength(0);

        const planAfterStaleAck = await outboxB.loadDispatchPlan(entry.opId);
        expect(planAfterStaleAck.records[0].state).toBe('acked');
        expect(planAfterStaleAck.records[0].receipt.tag).toBe('fresh-owner');
        expect(planAfterStaleAck.records[0].receipt.revision).toBe(1);

        // Second check: stale rejection (409 conflict) on North after takeover must NOT clobber newer 'acked' state or emit syncError
        let rejectStaleNorth;
        let staleNorthClaimedResolve;
        const staleNorthClaimed = new Promise(resolve => { staleNorthClaimedResolve = resolve });

        outboxA.dispatchRecord = async ({record}) => {
            expect(record.key).toBe('North');
            staleNorthClaimedResolve();
            return new Promise((resolve, reject) => { rejectStaleNorth = reject })
        };

        const flushANorthPromise = outboxA.flush();
        await staleNorthClaimed;
        await new Promise(resolve => setTimeout(resolve, 35));

        outboxB.dispatchRecord = async ({record, requestOpId}) => ({
            data: {key: record.key, opId: requestOpId, revision: 2, tag: 'fresh-north'}
        });

        const resBNorth = await outboxB.resume();
        expect(resBNorth).toEqual({
            ackedEntries: 1,
            ackedRecords: 1,
            pendingCount: 0,
            syncState   : 'idle'
        });

        const conflictErr = new Error('Stale 409');
        conflictErr.status = 409;
        rejectStaleNorth(conflictErr);

        const resANorth = await flushANorthPromise;
        expect(resANorth.syncState).toBe('idle');
        expect(aEvents.errors).toHaveLength(0);
        expect(await journalB.getPendingEntries()).toHaveLength(0);
        expect(await outboxB.loadDispatchPlan(entry.opId)).toBeNull();

        // Third check: createOnly and acquireLease refuse atomically once the journal entry is acked
        const stalePlan     = outboxA.createDispatchPlan(entry);
        const createRefused = await outboxA.saveDispatchPlan(stalePlan, {createOnly: true, expectedRevision: 0});
        const leaseRefused  = await outboxA.saveDispatchPlan(stalePlan, {acquireLease: true, expectedRevision: 1, memberIndex: 0});

        expect(createRefused).toEqual({committed: false, plan: null, staleEntry: true});
        expect(leaseRefused).toEqual({committed: false, plan: null, staleEntry: true});
        expect(await outboxA.loadDispatchPlan(entry.opId)).toBeNull()
    })
});
