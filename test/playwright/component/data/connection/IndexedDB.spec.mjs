import {test, expect} from '@playwright/test';

const FIXTURE = 'test/playwright/component/apps/connection-indexeddb/index.html';

/**
 * @summary Origin-backed Chromium verification for Neo.data.connection.IndexedDB covering multi-store schema
 * upgrades, incremental CRUD, unbounded & paginated reads, cross-lifecycle persistence, real multi-window
 * `onversionchange` release, and `Neo.worker.Data` Pipeline + Store integration.
 */
test.describe('Neo.data.connection.IndexedDB in real browser IndexedDB & Data worker', () => {
    let   sequence   = 0;
    const createdDbs = [];

    const nextDbName = label => {
        const name = `neo-idb-test-${label}-${Date.now()}-${++sequence}`;
        createdDbs.push(name);
        return name
    };

    async function drive(page, query) {
        const params = new URLSearchParams({...query, n: String(++sequence)}),
              path   = `../../test/playwright/component/apps/connection-indexeddb/driver.mjs?${params}`,
              result = await page.evaluate(modulePath => Neo.worker.App.loadModule({path: modulePath}), path);
        expect(result.success, JSON.stringify(result)).toBe(true)
    }

    async function readReceipt(page) {
        return page.evaluate(() => Neo.worker.App.getConfigs({id: 'connection-indexeddb-viewport', keys: 'receipt'}))
    }

    test.afterEach(async ({page}) => {
        await drive(page, {action: 'destroy'}).catch(() => {});
        const names = createdDbs.splice(0);
        if (names.length > 0 && !page.isClosed()) {
            await page.evaluate(dbNames => Promise.all(dbNames.map(name => new Promise(resolve => {
                const req = indexedDB.deleteDatabase(name);
                req.onsuccess = req.onerror = req.onblocked = () => resolve()
            }))), names).catch(() => {})
        }
    });

    test('multi-store schema, indexes, incremental CRUD, unbounded/paginated reads, and persistence across reopen', async ({page}) => {
        const dbName = nextDbName('crud');
        await page.goto(FIXTURE);
        await page.waitForSelector('#connection-indexeddb-viewport', {state: 'attached'});

        await drive(page, {action: 'crud', dbName});
        const r = await readReceipt(page);

        // Unbounded read with Store#load default {page: 1, pageSize: 0} returns all 4 rows
        expect(r.unbounded.totalCount).toBe(4);
        expect(r.unbounded.data.map(row => row.id)).toEqual(['r1', 'r2', 'r3', 'r4']);

        // Paginated & offset/limit reads preserve exact totalCount
        expect(r.paginated.totalCount).toBe(4);
        expect(r.paginated.data.map(row => row.id)).toEqual(['r3', 'r4']);
        expect(r.byOffset.totalCount).toBe(4);
        expect(r.byOffset.data.map(row => row.id)).toEqual(['r2', 'r3']);

        // Key, keys, index, and serializable range reads
        expect(r.byKey).toEqual({data: [{category: 'beta', id: 'r2', label: 'Two', score: 20}], totalCount: 1});
        expect(r.byKeys.data.map(row => row.id)).toEqual(['r4', 'r1']);
        expect(r.byKeys.totalCount).toBe(2);
        expect(r.byIndex.data.map(row => row.id)).toEqual(['r1', 'r3']);
        expect(r.byRange.data.map(row => row.id)).toEqual(['r2', 'r3']);

        // Multi-store writes at version: 1 succeeded with zero NotFoundError
        expect(r.journalAll.totalCount).toBe(1);
        expect(r.journalAll.data[0].op).toBe('seed');
        expect(r.journalAll.data[0].seq).toBe(1);
        expect(r.metaAll.data).toEqual([{key: 'schemaVersion', value: 1}]);

        // Incremental update kept untouched rows intact
        expect(r.afterUpdate.data.find(row => row.id === 'r2').label).toBe('Two-Updated');
        expect(r.afterUpdate.data.find(row => row.id === 'r1').label).toBe('One');

        // Incremental deletes, delete({all: true}), clear(), and persistence after destroy + reopen
        expect(r.afterDelete.data.map(row => row.id)).toEqual(['r2', 'r4']);
        expect(r.journalCleared.data).toEqual([]);
        expect(r.metaCleared.data).toEqual([]);
        expect(r.persisted.totalCount).toBe(2);
        expect(r.persisted.data.map(row => row.id)).toEqual(['r2', 'r4']);
        expect(r.persisted.data[0].label).toBe('Two-Updated')
    });

    test('multi-window version: 2 upgrade triggers onversionchange and releases version: 1 handle without blocking', async ({page, context}) => {
        const dbName = nextDbName('upgrade');
        await page.goto(FIXTURE);
        await page.waitForSelector('#connection-indexeddb-viewport', {state: 'attached'});
        await drive(page, {action: 'open-v1', dbName});

        const page2 = await context.newPage();
        try {
            await page2.goto(FIXTURE);
            await page2.waitForSelector('#connection-indexeddb-viewport', {state: 'attached'});
            await drive(page2, {action: 'upgrade-v2', dbName});

            const r2 = await readReceipt(page2);
            expect(r2.snaps.data).toEqual([{id: 'snap-1', ok: true}]);
            expect(r2.records.data.map(row => row.id)).toEqual(['seed']);

            // Verify first window observed versionChange and closed its v1 handle cleanly
            const v1Changes = await page.evaluate(() => Neo.worker.App.getConfigs({id: 'connection-indexeddb-viewport', keys: 'versionChanges'}));
            expect(v1Changes).toHaveLength(1);
            expect(v1Changes[0]).toMatchObject({dbName, newVersion: 2, oldVersion: 1})
        } finally {
            await drive(page2, {action: 'destroy'}).catch(() => {});
            await page2.close()
        }
    });

    test('Neo.worker.Data Pipeline loads Neo.data.connection.IndexedDB and delivers {data, totalCount} to a Store', async ({page}) => {
        const dbName = nextDbName('data-worker');
        await page.goto(FIXTURE);
        await page.waitForSelector('#connection-indexeddb-viewport', {state: 'attached'});

        await drive(page, {action: 'data-worker-store', dbName});
        const r = await readReceipt(page);

        expect(r.remoteId).toBeTruthy();
        expect(r.totalCount).toBe(3);
        expect(r.loadedItems).toEqual([
            {category: 'ops', id: 'w1', label: 'Worker One',        score: 100},
            {category: 'ops', id: 'w2', label: 'Worker Two Edited', score: 250},
            {category: 'dev', id: 'w3', label: 'Worker Three',      score: 300}
        ]);
        expect(r.afterDeleteItems).toEqual(['w2', 'w3']);
        expect(r.afterDeleteAll).toBe(0)
    });

    test('preserves typed error.code across Data worker and emits zero unhandled rejections on batch errors', async ({page}) => {
        const dbName     = nextDbName('errors'),
              pageErrors = [];

        page.on('pageerror', err => pageErrors.push(err.message));

        await page.goto(FIXTURE);
        await page.waitForSelector('#connection-indexeddb-viewport', {state: 'attached'});

        await drive(page, {action: 'error-handling', dbName});
        const r = await readReceipt(page);

        expect(r.workerCreateMissing).toMatchObject({code: 'NEO_INDEXEDDB_STORE_NOT_FOUND', isError: true});
        expect(r.workerUpdateMissing).toMatchObject({code: 'NEO_INDEXEDDB_STORE_NOT_FOUND', isError: true});
        expect(r.workerDeleteMissing).toMatchObject({code: 'NEO_INDEXEDDB_STORE_NOT_FOUND', isError: true});

        expect(r.batchError).toMatchObject({code: 'NEO_INDEXEDDB_TRANSACTION_FAILED', isError: true});
        expect(r.unhandledCount).toBe(0);

        // Same-tick create() + dbName switch either completes cleanly or rejects with a normalized NEO_INDEXEDDB_* code
        if (r.raceError) {
            expect(r.raceError.isError).toBe(true);
            expect(String(r.raceError.code)).toMatch(/^NEO_INDEXEDDB_/)
        }

        expect(pageErrors).toEqual([])
    })
});
