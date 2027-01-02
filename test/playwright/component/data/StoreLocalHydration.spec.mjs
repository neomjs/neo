import {test, expect} from '@playwright/test';

const FIXTURE = 'test/playwright/component/apps/store-local-hydration/index.html';

/**
 * @summary Origin-backed Chromium verification for `Neo.data.Store` cold-restart offline hydration
 * through real browser IndexedDB, `Neo.data.Pipeline` (Data-worker and App-worker execution),
 * `Neo.data.OfflineJournal`, and `Neo.data.StoreHistory`.
 */
test.describe('Neo.data.Store cold-restart offline hydration in real browser IndexedDB', () => {
    let   sequence   = 0;
    const createdDbs = [];

    const nextDbName = label => {
        const name = `neo-store-local-hydration-${label}-${Date.now()}-${++sequence}`;
        createdDbs.push(name);
        return name
    };

    async function drive(page, query) {
        const params = new URLSearchParams({...query, n: String(++sequence)}),
              path   = `../../test/playwright/component/apps/store-local-hydration/driver.mjs?${params}`,
              result = await page.evaluate(modulePath => Neo.worker.App.loadModule({path: modulePath}), path);
        expect(result.success, JSON.stringify(result)).toBe(true)
    }

    async function readReceipt(page) {
        return page.evaluate(() => Neo.worker.App.getConfigs({id: 'store-local-hydration-viewport', keys: 'receipt'}))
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

    test('recovers pending deltas, inverted undo, active filters/sorters, and mid-stack StoreHistory across cold restart via Data-worker Pipeline', async ({page}) => {
        const dbName     = nextDbName('data-worker');
        const pageErrors = [];

        page.on('pageerror', err => pageErrors.push(err.message));

        await page.goto(FIXTURE);
        await page.waitForSelector('#store-local-hydration-viewport', {state: 'attached'});

        await drive(page, {action: 'cold-restart-data-worker', dbName});
        const r = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(r.remoteId).toBeTruthy();

        // Zero premature filter/sort events; localHydrate strictly precedes load
        expect(r.events).toEqual(['localHydrate', 'load']);
        expect(r.hydrateEvent).toMatchObject({
            historyAttached: true,
            historyDepth   : 2,
            recordCount    : 3,
            replayedOps    : 3,
            skippedOps     : []
        });
        expect(r.hydrateEvent).toMatchObject(r.loadSummary);

        // Row 1 (score 10 -> 45) crossed >= 20 filter and sorted DESC first: [1 (45), 3 (30), 2 (20)]
        expect(r.loadIds).toEqual([1, 3, 2]);
        expect(r.afterLoadRows).toEqual([
            {id: 1, name: 'Alpha-1', score: 45},
            {id: 3, name: 'Gamma',   score: 30},
            {id: 2, name: 'Beta',    score: 20}
        ]);

        // Zero duplicate journal entries recorded during cold-restart hydration
        expect(r.afterLoadSeqs).toEqual([1, 2, 3]);
        expect(r.hydratedHistory).toEqual({
            canRedo : true,
            canUndo : true,
            cursor  : 0,
            sequence: 2
        });

        // Post-recovery Redo & Undo commit cleanly and continue monotonic seq + lineage
        expect(r.redoResult).toEqual({status: 'committed'});
        expect(r.afterRedoRow1Score).toBe(50);
        expect(r.afterRedoRow2Name).toBe('Beta-1');
        expect(r.undo1Result).toEqual({status: 'committed'});
        expect(r.undo2Result).toEqual({status: 'committed'});
        expect(r.afterUndo2Row1Name).toBe('Alpha');
        expect(r.afterUndo2Row1Score).toBe(10);
        expect(r.finalSeqs).toEqual([1, 2, 3, 4, 5, 6]);
        expect(r.finalMeta).toMatchObject({
            historyCursor  : -1,
            historySequence: 2,
            journalHeadSeq : 6,
            recoveryId     : 'browser-lineage-1',
            snapshotHeadSeq: 6,
            snapshotStale  : false
        })
    });

    test('replays no-history Turbo Mode edits and revives Date values across real IndexedDB cold restart', async ({page}) => {
        const dbName     = nextDbName('turbo');
        const pageErrors = [];

        page.on('pageerror', err => pageErrors.push(err.message));

        await page.goto(FIXTURE);
        await page.waitForSelector('#store-local-hydration-viewport', {state: 'attached'});

        await drive(page, {action: 'turbo-no-history-cold-restart', dbName});
        const r = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(r.row1IsRaw).toBe(true);
        expect(r.row1DateOk).toBe(true);
        expect(r.row1Name).toBe('Alpha-Turbo');
        expect(r.loadIds).toEqual([1, 3, 2]);
        expect(r.seqs).toEqual([1])
    });

    test('refuses StoreHistory attachment across distinct IndexedDB databases even when scalar rows match', async ({page}) => {
        const dbName     = nextDbName('cross-a');
        const dbNameB    = nextDbName('cross-b');
        const pageErrors = [];

        page.on('pageerror', err => pageErrors.push(err.message));

        await page.goto(FIXTURE);
        await page.waitForSelector('#store-local-hydration-viewport', {state: 'attached'});

        await drive(page, {action: 'cross-db-refusal', dbName, dbNameB});
        const r = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(r.hydrateEvent.historyAttached).toBe(false);
        expect(r.hydrateEvent.historyDepth).toBe(0);
        expect(r.historyState).toEqual({canRedo: false, canUndo: false, cursor: -1})
    });

    test('degrades cleanly on missing IndexedDB object store without hanging Store#load()', async ({page}) => {
        const dbName     = nextDbName('missing-store');
        const pageErrors = [];

        page.on('pageerror', err => pageErrors.push(err.message));

        await page.goto(FIXTURE);
        await page.waitForSelector('#store-local-hydration-viewport', {state: 'attached'});

        await drive(page, {action: 'missing-store-degradation', dbName});
        const r = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(r.errors).toEqual([{code: 'NEO_INDEXEDDB_STORE_NOT_FOUND', operation: 'load'}]);
        expect(r.hydrateEvent).toMatchObject({
            historyAttached: false,
            historyDepth   : 0,
            recordCount    : 0,
            replayedOps    : 0,
            skippedOps     : []
        });
        expect(r.loadEventHasHydrate).toBe(true);
        expect(r.state).toEqual({
            isLoaded     : true,
            isLoading    : false,
            isLoadPending: false,
            itemCount    : 0
        })
    });

    test('preserves IndexedDB totalCount and avoids false skippedOps across paged cold-restart loads', async ({page}) => {
        const dbName     = nextDbName('paged');
        const pageErrors = [];

        page.on('pageerror', err => pageErrors.push(err.message));

        await page.goto(FIXTURE);
        await page.waitForSelector('#store-local-hydration-viewport', {state: 'attached'});

        await drive(page, {action: 'paged-cold-restart', dbName});
        const r = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(r.afterPage1).toMatchObject({
            count     : 3,
            load      : {count: 3, total: 10},
            row1Name  : 'Row 1 Edited',
            totalCount: 10
        });
        expect(r.afterPage1.hydrate).toMatchObject({
            historyAttached: false,
            recordCount    : 3,
            replayedOps    : 1,
            skippedOps     : []
        });
        expect(r.afterPage2).toMatchObject({
            count     : 6,
            load      : {count: 6, total: 10},
            row1Name  : 'Row 1 Edited',
            row5Name  : 'Row 5 Edited',
            totalCount: 10
        });
        expect(r.afterPage2.hydrate).toMatchObject({
            historyAttached: true,
            historyDepth   : 2,
            recordCount    : 6,
            replayedOps    : 1,
            skippedOps     : []
        });
        expect(r.undo1).toEqual({status: 'committed'});
        expect(r.afterUndo1Row5).toBe('Row 5');
        expect(r.undo2).toEqual({status: 'committed'});
        expect(r.afterUndo2Row1).toBe('Row 1')
    })
});
