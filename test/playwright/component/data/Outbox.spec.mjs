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
    })
});
