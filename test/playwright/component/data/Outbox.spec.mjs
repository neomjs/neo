import {test, expect}       from '@playwright/test';
import ReconciliationServer from '../../util/ReconciliationServer.mjs';

const FIXTURE = 'test/playwright/component/apps/outbox/index.html';

/**
 * @summary Origin-backed Chromium verification for `Neo.data.Outbox` using real browser IndexedDB
 * and real browser `Fetch` (`PATCH /records/:key`) against a loopback `ReconciliationServer`, proving
 * applied-but-lost ACK cold-restart recovery across a full page reload and 3-transition `edit -> undo -> redo`
 * (`2 -> 4 -> 6`) convergence.
 */
test.describe('Neo.data.Outbox in real browser IndexedDB and Fetch', () => {
    let   sequence   = 0;
    const createdDbs = [];
    const servers    = [];

    const nextDbName = label => {
        const name = `neo-outbox-${label}-${Date.now()}-${++sequence}`;
        createdDbs.push(name);
        return name
    };

    const startServer = async () => {
        const server = new ReconciliationServer({
            records: {
                Cedar: {id: 'Cedar', name: 'Cedar', score: 10, status: 'open'},
                North: {id: 'North', name: 'North', score: 20, status: 'open'}
            }
        });
        await server.start();
        servers.push(server);
        return server
    };

    async function drive(page, query) {
        const params = new URLSearchParams({...query, n: String(++sequence)}),
              path   = `../../test/playwright/component/apps/outbox/driver.mjs?${params}`,
              result = await page.evaluate(modulePath => Neo.worker.App.loadModule({path: modulePath}), path);
        expect(result.success, JSON.stringify(result)).toBe(true)
    }

    async function readReceipt(page) {
        return page.evaluate(() => Neo.worker.App.getConfigs({id: 'outbox-viewport', keys: 'receipt'}))
    }

    test.afterEach(async ({page}) => {
        await drive(page, {action: 'destroy'}).catch(() => {});

        for (const server of servers.splice(0).reverse()) {
            await server.close().catch(() => {})
        }

        const names = createdDbs.splice(0);
        if (names.length > 0 && !page.isClosed()) {
            await page.evaluate(dbNames => Promise.all(dbNames.map(name => new Promise(resolve => {
                const req = indexedDB.deleteDatabase(name);
                req.onsuccess = req.onerror = req.onblocked = () => resolve()
            }))), names).catch(() => {})
        }
    });

    test('recovers applied-but-lost ACK across a full browser page reload without resending Cedar', async ({page}) => {
        const dbName     = nextDbName('cold-reload');
        const server     = await startServer();
        const pageErrors = [];
        const requests   = [];
        let   armedDrop  = false;

        page.on('pageerror', err => pageErrors.push(err.message));

        server.server.on('request', (req, res) => {
            if (req.method !== 'OPTIONS') {
                requests.push({method: req.method, url: req.url})
            }

            // Immediately after Cedar finishes its 200 ACK, arm the lost ACK for North
            if (!armedDrop && req.method === 'PATCH' && req.url === '/records/Cedar') {
                armedDrop = true;
                res.on('finish', () => server.injectNextAckDrop())
            }
        });

        await page.goto(FIXTURE);
        await page.waitForSelector('#outbox-viewport', {state: 'attached'});

        // Phase 1: Cedar ACKs, North applies on server and loses ACK in real browser Fetch
        await drive(page, {action: 'batch-drop-phase1', baseUrl: server.url, dbName});
        const r1 = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(r1.result).toEqual({
            ackedEntries: 0,
            ackedRecords: 1,
            pendingCount: 1,
            syncState   : 'offline'
        });
        expect(r1.planStates).toEqual(['acked', 'inFlight']);
        expect(r1.northOpId).toBeTruthy();
        expect(server.appliedOpCount).toBe(2);

        const auditCountBeforeReload = server.getAuditLog().length;

        // Full browser page reload (new App worker, fresh JS heap, same origin IndexedDB)
        await page.reload();
        await page.waitForSelector('#outbox-viewport', {state: 'attached'});

        // Phase 2: Fresh Outbox + OfflineJournal reopens real IndexedDB and finishes only North
        await drive(page, {action: 'cold-restart-flush', baseUrl: server.url, dbName});
        const r2 = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(r2.pendingBeforeCount).toBe(1);
        expect(r2.pendingAfterCount).toBe(0);
        expect(r2.planAfter).toBeNull();
        expect(r2.recordAckedKeys).toEqual(['North']);
        expect(r2.recordAckedOpIds).toEqual([r1.northOpId]);
        expect(r2.result).toEqual({
            ackedEntries: 1,
            ackedRecords: 1,
            pendingCount: 0,
            syncState   : 'idle'
        });

        const afterReloadAudit = server.getAuditLog().slice(auditCountBeforeReload);
        expect(afterReloadAudit).toHaveLength(1);
        expect(afterReloadAudit[0]).toMatchObject({
            ackDropped: false,
            key       : 'North',
            opId      : r1.northOpId,
            outcome   : 'duplicate'
        });
        expect(server.appliedOpCount).toBe(2);
        expect(requests.map(r => `${r.method} ${r.url}`)).toEqual([
            'PATCH /records/Cedar',
            'PATCH /records/North',
            'PATCH /records/North'
        ])
    });

    test('converges edit -> undo -> redo (2 -> 4 -> 6) with lost ACK on row 2 of every transition in real Chromium', async ({page}) => {
        const dbName     = nextDbName('edit-undo-redo');
        const server     = await startServer();
        const pageErrors = [];
        const patchUrls  = [];

        page.on('pageerror', err => pageErrors.push(err.message));

        server.server.on('request', (req, res) => {
            if (req.method === 'PATCH') {
                patchUrls.push(req.url)
            }

            if (req.method === 'PATCH' && req.url === '/records/Cedar') {
                res.on('finish', () => server.injectNextAckDrop())
            }
        });

        await page.goto(FIXTURE);
        await page.waitForSelector('#outbox-viewport', {state: 'attached'});

        await drive(page, {action: 'edit-undo-redo', baseUrl: server.url, dbName});
        const r = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(r.transitions).toHaveLength(3);

        const expectedApplied = [2, 4, 6];

        r.transitions.forEach((step, idx) => {
            expect(step.first).toEqual({
                ackedEntries: 0,
                ackedRecords: 1,
                pendingCount: 1,
                syncState   : 'offline'
            });
            expect(step.retry).toEqual({
                ackedEntries: 1,
                ackedRecords: 1,
                pendingCount: 0,
                syncState   : 'idle'
            });
            expect(step.server.appliedOpCount).toBe(expectedApplied[idx]);
            expect(step.server.records).toEqual(step.store)
        });

        // Verify zero ?method=PATCH leakage on any request
        patchUrls.forEach(url => expect(url).not.toContain('?'));

        const log        = server.getAuditLog();
        const applied    = log.filter(item => item.outcome === 'applied');
        const duplicates = log.filter(item => item.outcome === 'duplicate');
        const dropped    = log.filter(item => item.ackDropped);

        expect(applied).toHaveLength(6);
        expect(new Set(applied.map(item => item.opId)).size).toBe(6);
        expect(dropped).toHaveLength(3);
        expect(duplicates).toHaveLength(3);
        expect(duplicates.map(item => item.opId)).toEqual(dropped.map(item => item.opId))
    });

    test('RA-1: two concurrent Outbox readers on one IndexedDB share one Cedar requestOpId and recover lost reply without conflict', async ({page}) => {
        const dbName     = nextDbName('ra1-two-readers');
        const server     = await startServer();
        const pageErrors = [];

        page.on('pageerror', err => pageErrors.push(err.message));

        // Arm lost ACK for the very first write (Cedar)
        server.injectNextAckDrop();

        await page.goto(FIXTURE);
        await page.waitForSelector('#outbox-viewport', {state: 'attached'});

        await drive(page, {action: 'ra1-two-reader-lost-reply', baseUrl: server.url, dbName});
        const r = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(r.pendingAfterCount).toBe(0);
        expect(r.planAfter).toBeNull();
        expect(r.resC.syncState).toBe('idle');

        const log          = server.getAuditLog();
        const cedarEntries = log.filter(item => item.key === 'Cedar');
        const cedarOpIds   = new Set(cedarEntries.map(item => item.opId));
        const conflicts    = log.filter(item => item.outcome === 'conflict');

        expect(cedarOpIds.size).toBe(1);
        expect(conflicts).toHaveLength(0);
        expect(server.appliedOpCount).toBe(2);

        const snap = await (await fetch(`${server.url}/records`)).json();
        expect(snap.records.Cedar.score).toBe(41);
        expect(snap.records.North.score).toBe(52)
    });

    test('RA-1: delayed second reader reaching plan creation after first reader recovered sends no fourth PATCH and leaves no stale plan', async ({page}) => {
        const pageErrors = [];

        page.on('pageerror', err => pageErrors.push(err.message));

        await page.goto(FIXTURE);
        await page.waitForSelector('#outbox-viewport', {state: 'attached'});

        for (const mode of ['create-only', 'pending-read', 'empty-plan']) {
            const dbName = nextDbName(`ra1-late-${mode}`);
            const server = await startServer();

            server.injectNextAckDrop();

            await drive(page, {action: 'ra1-late-first-claim', baseUrl: server.url, dbName, mode});
            const r = await readReceipt(page);

            expect(pageErrors).toEqual([]);
            expect(r.journalStateAfterA).toBe('acked');
            expect(r.planAfterA).toBeNull();
            expect(r.resA1).toEqual({
                ackedEntries: 0,
                ackedRecords: 0,
                pendingCount: 1,
                syncState   : 'offline'
            });
            expect(r.resA2).toEqual({
                ackedEntries: 1,
                ackedRecords: 2,
                pendingCount: 0,
                syncState   : 'idle'
            });

            // Delayed reader B must refuse plan creation atomically and leave zero stale plan or conflict
            expect(r.resB).toEqual({
                ackedEntries: 0,
                ackedRecords: 0,
                pendingCount: 0,
                syncState   : 'idle'
            });
            expect(r.journalStateReopen).toBe('acked');
            expect(r.pendingReopenCount).toBe(0);
            expect(r.planOnReopen).toBeNull();
            expect(r.resC.syncState).toBe('idle');

            const log          = server.getAuditLog();
            const cedarEntries = log.filter(item => item.key === 'Cedar');
            const cedarOpIds   = new Set(cedarEntries.map(item => item.opId));
            const conflicts    = log.filter(item => item.outcome === 'conflict');

            expect(log).toHaveLength(3);
            expect(cedarOpIds.size).toBe(1);
            expect(conflicts).toHaveLength(0);
            expect(server.appliedOpCount).toBe(2);

            const snap = await (await fetch(`${server.url}/records`)).json();
            expect(snap.records.Cedar.score).toBe(41);
            expect(snap.records.North.score).toBe(52)
        }
    });

    test('RA-2: rebinding pipeline or journal.connection or pausing after lease claim never delivers to wrong target or reports false sync', async ({page}) => {
        const pageErrors = [];

        page.on('pageerror', err => pageErrors.push(err.message));

        await page.goto(FIXTURE);
        await page.waitForSelector('#outbox-viewport', {state: 'attached'});

        // 1. Swap outbox.pipeline to server B inside Cedar recordAcked -> North NOT sent to B, not synced
        const db1     = nextDbName('ra2-swap-pipe');
        const serverA = await startServer();
        const serverB = await startServer();

        await drive(page, {action: 'ra2-swap-pipeline-in-ack', baseUrl: serverA.url, baseUrlB: serverB.url, dbName: db1});
        const r1 = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(serverB.getAuditLog()).toHaveLength(0);
        expect(serverA.appliedOpCount).toBe(1);
        expect(r1.syncedCount).toBe(0);
        expect(r1.result.ackedEntries).toBe(0);
        expect(r1.pendingAfterCount).toBe(1);

        // 2. Swap journal.connection inside Cedar recordAcked (both 2-record and 1-record batches) -> NOT reported entrySynced, DB A stays pending
        const db2A = nextDbName('ra2-swap-conn-a');
        const db2B = nextDbName('ra2-swap-conn-b');
        createdDbs.push(`${db2A}-two-a`, `${db2B}-two-b`, `${db2A}-one-a`, `${db2B}-one-b`);
        const server2A = await startServer();
        const server2B = await startServer();

        await drive(page, {action: 'ra2-swap-connection-in-ack', baseUrl: server2A.url, baseUrlB: server2B.url, dbName: db2A, dbNameB: db2B});
        const r2 = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(server2A.appliedOpCount).toBe(1);
        expect(server2B.appliedOpCount).toBe(1);
        expect(r2.twoRecord.syncedCount).toBe(0);
        expect(r2.twoRecord.result.ackedEntries).toBe(0);
        expect(r2.twoRecord.pendingInDbACount).toBe(1);
        expect(r2.oneRecord.syncedCount).toBe(0);
        expect(r2.oneRecord.result.ackedEntries).toBe(0);
        expect(r2.oneRecord.pendingInDbACount).toBe(1);

        // 3. Rebind BOTH pipeline and journal.connection after awaited lease save -> Cedar NOT sent to A or B
        const db3A     = nextDbName('ra2-rebind-lease-a');
        const db3B     = nextDbName('ra2-rebind-lease-b');
        const server3A = await startServer();
        const server3B = await startServer();

        await drive(page, {action: 'ra2-rebind-after-lease', baseUrl: server3A.url, baseUrlB: server3B.url, dbName: db3A, dbNameB: db3B});
        const r3 = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(r3.reboundOnce).toBe(true);
        expect(server3A.getAuditLog()).toHaveLength(0);
        expect(server3B.getAuditLog()).toHaveLength(0);
        expect(r3.syncedCount).toBe(0);
        expect(r3.pendingInDbACount).toBe(1);
        expect(r3.cedarPlanState).toBe('pending');

        // 4. Pause after awaited lease save -> Cedar NOT sent, then resume() completes both Cedar and North
        const db4     = nextDbName('ra2-pause-lease');
        const server4 = await startServer();

        await drive(page, {action: 'ra2-pause-after-lease-then-resume', baseUrl: server4.url, dbName: db4});
        const r4 = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(r4.pausedOnce).toBe(true);
        expect(r4.appliedWhilePaused).toBe(0);
        expect(r4.cedarStatePaused).toBe('pending');
        expect(r4.pausedResult.ackedRecords).toBe(0);
        expect(r4.resumedResult).toEqual({
            ackedEntries: 1,
            ackedRecords: 2,
            pendingCount: 0,
            syncState   : 'idle'
        });
        expect(r4.pendingAfterCount).toBe(0);
        expect(r4.planAfter).toBeNull();
        expect(server4.appliedOpCount).toBe(2)
    });

    test('RA-3: detaches recordAcked event payloads from in-flight batch state so listener mutations cannot corrupt North or re-send Cedar', async ({page}) => {
        const dbBase = nextDbName('ra3-mutations');
        createdDbs.push(`${dbBase}-mutate`, `${dbBase}-reverse`);
        const serverMut  = await startServer();
        const serverRev  = await startServer();
        const pageErrors = [];
        const revPatches = [];

        page.on('pageerror', err => pageErrors.push(err.message));

        serverRev.server.on('request', req => {
            if (req.method === 'PATCH') revPatches.push(req.url)
        });

        await page.goto(FIXTURE);
        await page.waitForSelector('#outbox-viewport', {state: 'attached'});

        await drive(page, {action: 'ra3-listener-mutations', baseUrl: serverMut.url, baseUrlB: serverRev.url, dbName: dbBase});
        const r = await readReceipt(page);

        expect(pageErrors).toEqual([]);

        // Case 1: mutating event.entry.records[1].after.score = 94 leaves North at 52 on server & journal
        const snapMut = await (await fetch(`${serverMut.url}/records`)).json();
        expect(r.mutateCase.result.syncState).toBe('idle');
        expect(r.mutateCase.ackedKeys).toEqual(['Cedar', 'North']);
        expect(r.mutateCase.ackedEntryState).toBe('acked');
        expect(r.mutateCase.ackedEntryNorthScore).toBe(52);
        expect(snapMut.records.Cedar.score).toBe(41);
        expect(snapMut.records.North.score).toBe(52);

        // Case 2: reversing event.entry.records sends Cedar once and North once with distinct opIds
        const snapRev = await (await fetch(`${serverRev.url}/records`)).json();
        expect(r.reverseCase.result.syncState).toBe('idle');
        expect(r.reverseCase.ackedKeys).toEqual(['Cedar', 'North']);
        expect(revPatches).toEqual(['/records/Cedar', '/records/North']);
        expect(serverRev.appliedOpCount).toBe(2);
        expect(snapRev.records.Cedar.score).toBe(41);
        expect(snapRev.records.North.score).toBe(52)
    });

    test('RA-4: failed dispatch-plan cleanup surfaces NEO_OUTBOX_CLEANUP_ERROR and recovers on reopen with zero HTTP requests', async ({page}) => {
        const dbName     = nextDbName('ra4-cleanup');
        const server     = await startServer();
        const pageErrors = [];

        page.on('pageerror', err => pageErrors.push(err.message));

        await page.goto(FIXTURE);
        await page.waitForSelector('#outbox-viewport', {state: 'attached'});

        await drive(page, {action: 'ra4-cleanup-failure-and-recovery', baseUrl: server.url, dbName});
        const r = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(r.syncedCount).toBe(0);
        expect(r.failResult.syncState).toBe('error');
        expect(r.failSyncState).toBe('error');
        expect(r.syncErrors).toHaveLength(1);
        expect(r.syncErrors[0]).toMatchObject({
            code       : 'NEO_OUTBOX_CLEANUP_ERROR',
            record     : null,
            requestOpId: null,
            status     : null
        });
        expect(r.planAfterFailStates).toEqual(['acked', 'acked']);
        expect(r.pendingAfterFailCount).toBe(0);

        // Reopen + flush must remove the orphaned plan with ZERO additional HTTP requests
        expect(r.appliedBeforeRecovery).toBe(2);
        expect(server.getAuditLog()).toHaveLength(2);
        expect(r.planAfterRecovery).toBeNull();
        expect(r.pendingAfterRecoveryCount).toBe(0);
        expect(r.recoveryResult).toEqual({
            ackedEntries: 0,
            ackedRecords: 0,
            pendingCount: 0,
            syncState   : 'idle'
        })
    });

    test('#25282: handles partial-batch Cedar 200 / North 409 across reject-conflict, server-wins, client-wins, and custom-merge in real Chromium', async ({page}) => {
        const pageErrors = [];

        page.on('pageerror', err => pageErrors.push(err.message));

        await page.goto(FIXTURE);
        await page.waitForSelector('#outbox-viewport', {state: 'attached'});

        // 1. reject-conflict (default)
        const dbReject  = nextDbName('conflict-reject');
        const srvReject = await startServer();
        srvReject.mutateServerRecord('North', {score: 99, status: 'remote-edit'});

        await drive(page, {action: 'conflicts-partial-batch-and-policies', baseUrl: srvReject.url, dbName: dbReject, policy: 'reject-conflict'});
        const rReject = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(rReject.result).toEqual({ackedEntries: 0, ackedRecords: 1, pendingCount: 1, syncState: 'error'});
        expect(rReject.planStates).toEqual(['acked', 'conflict']);
        expect(rReject.pendingAfterCount).toBe(1);
        expect(rReject.syncedCount).toBe(0);
        expect(rReject.conflicts).toEqual([{
            appliedKeys   : ['Cedar'],
            conflictedKeys: ['North'],
            localScore    : 52,
            policy        : 'reject-conflict',
            resolution    : 'reject-conflict',
            serverScore   : 99
        }]);
        expect(rReject.storeNorth.score).toBe(52);

        // 2. server-wins
        const dbServer  = nextDbName('conflict-server-wins');
        const srvServer = await startServer();
        srvServer.mutateServerRecord('North', {score: 99, status: 'remote-edit'});

        await drive(page, {action: 'conflicts-partial-batch-and-policies', baseUrl: srvServer.url, dbName: dbServer, policy: 'server-wins'});
        const rServer = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(rServer.result).toEqual({ackedEntries: 1, ackedRecords: 2, pendingCount: 0, syncState: 'idle'});
        expect(rServer.syncedCount).toBe(1);
        expect(rServer.storeNorth).toEqual({score: 99, status: 'remote-edit'});
        expect(rServer.savedNorth).toMatchObject({id: 'North', score: 99, status: 'remote-edit'});

        // 3. client-wins
        const dbClient  = nextDbName('conflict-client-wins');
        const srvClient = await startServer();
        srvClient.mutateServerRecord('North', {score: 99, status: 'remote-edit'});

        await drive(page, {action: 'conflicts-partial-batch-and-policies', baseUrl: srvClient.url, dbName: dbClient, policy: 'client-wins'});
        const rClient = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(rClient.result).toEqual({ackedEntries: 1, ackedRecords: 2, pendingCount: 0, syncState: 'idle'});
        expect(rClient.storeNorth).toEqual({score: 52, status: 'updated'});
        expect(srvClient.records.get('North')).toMatchObject({score: 52, status: 'updated'});

        // 4. custom async merge
        const dbCustom  = nextDbName('conflict-custom-merge');
        const srvCustom = await startServer();
        srvCustom.mutateServerRecord('North', {score: 99, status: 'remote-edit'});

        await drive(page, {action: 'conflicts-partial-batch-and-policies', baseUrl: srvCustom.url, dbName: dbCustom, policy: 'custom-merge'});
        const rCustom = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(rCustom.result).toEqual({ackedEntries: 1, ackedRecords: 2, pendingCount: 0, syncState: 'idle'});
        expect(rCustom.conflicts[0]).toMatchObject({policy: 'custom', resolution: 'custom-merge'});
        expect(rCustom.storeNorth).toEqual({score: 151, status: 'merged'});
        expect(rCustom.savedNorth).toMatchObject({id: 'North', score: 151, status: 'merged'});
        expect(srvCustom.records.get('North')).toMatchObject({score: 151, status: 'merged'})
    });

    test('#25282: atomically writes acknowledged baselines into saved IndexedDB rows across compact() and full page reload with zero skippedOps', async ({page}) => {
        const dbName = nextDbName('ack-writethrough');
        const server = new ReconciliationServer({
            records: {
                Row1: {id: 'Row1', name: 'Row 1', score: 1, status: 'open'},
                Row2: {id: 'Row2', name: 'Row 2', score: 2, status: 'open'}
            }
        });
        await server.start();
        servers.push(server);

        const pageErrors = [];
        page.on('pageerror', err => pageErrors.push(err.message));

        await page.goto(FIXTURE);
        await page.waitForSelector('#outbox-viewport', {state: 'attached'});

        // Phase 1: ack edit on Row1 + Row2, queue newer pending edit on Row1, prove rollback on missing store, compact()
        await drive(page, {action: 'ack-writethrough-phase1', baseUrl: server.url, dbName});
        const r1 = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(r1.syncRes).toEqual({ackedEntries: 1, ackedRecords: 2, pendingCount: 0, syncState: 'idle'});
        expect(r1.rollbackCode).toBe('NEO_INDEXEDDB_STORE_NOT_FOUND');
        expect(r1.compactRes.removedCount).toBe(1);
        expect(r1.journalStates).toEqual([{baselinePersisted: null, seq: 2, state: 'pending'}]);
        expect(r1.savedRow1).toMatchObject({id: 'Row1', name: 'sent and acknowledged'});
        expect(r1.savedRow2).toMatchObject({id: 'Row2', name: 'sent and acknowledged'});

        // Full browser page reload (new App worker, fresh JS heap, offline — server closed before reload!)
        await server.close();
        await page.reload();
        await page.waitForSelector('#outbox-viewport', {state: 'attached'});

        // Phase 2: Offline cold Store#load() from IndexedDB alone recovers both Row1 (newer pending) and Row2 (acked) with 0 skippedOps
        await drive(page, {action: 'ack-writethrough-cold-reload', dbName});
        const r2 = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(r2.hydrateEvent).toMatchObject({
            replayedOps: 1,
            skippedOps : []
        });
        expect(r2.row1Name).toBe('typed afterwards');
        expect(r2.row2Name).toBe('sent and acknowledged')
    })
});
