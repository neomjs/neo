import {test, expect} from '@playwright/test';

const FIXTURE = 'test/playwright/component/apps/offline-journal/index.html';

/**
 * @summary Origin-backed Chromium verification for `Neo.data.OfflineJournal` using real browser IndexedDB
 * across both `StoreHistory` (multi-store DB, inverted undo deltas, snapshot reload, ack/compact, cold restart)
 * and no-history Turbo Mode (`StoreOffline` raw batch deltas, owned config-constructed connection).
 */
test.describe('Neo.data.OfflineJournal in real browser IndexedDB', () => {
    let   sequence   = 0;
    const createdDbs = [];

    const nextDbName = label => {
        const name = `neo-offline-journal-${label}-${Date.now()}-${++sequence}`;
        createdDbs.push(name);
        return name
    };

    async function drive(page, query) {
        const params = new URLSearchParams({...query, n: String(++sequence)}),
              path   = `../../test/playwright/component/apps/offline-journal/driver.mjs?${params}`,
              result = await page.evaluate(modulePath => Neo.worker.App.loadModule({path: modulePath}), path);
        expect(result.success, JSON.stringify(result)).toBe(true)
    }

    async function readReceipt(page) {
        return page.evaluate(() => Neo.worker.App.getConfigs({id: 'offline-journal-viewport', keys: 'receipt'}))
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

    test('persists edits, batches, inverted undo, and mid-stack StoreHistory snapshot across real IndexedDB reopen', async ({page}) => {
        const dbName     = nextDbName('history');
        const pageErrors = [];

        page.on('pageerror', err => pageErrors.push(err.message));

        await page.goto(FIXTURE);
        await page.waitForSelector('#offline-journal-viewport', {state: 'attached'});

        await drive(page, {action: 'history-roundtrip', dbName});
        const r = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(r.initialPendingCount).toBe(3);
        expect(r.reopenedCount).toBe(3);
        expect(r.reopenedEntries).toHaveLength(3);

        expect(r.reopenedEntries[0]).toMatchObject({
            action         : 'append',
            historyCursor  : 0,
            historySequence: 1,
            origin         : 'local',
            records        : [{after: {name: 'Alpha-1'}, before: {name: 'Alpha'}, key: 1}],
            seq            : 1,
            state          : 'pending'
        });
        expect(r.reopenedEntries[1]).toMatchObject({
            action         : 'append',
            historyCursor  : 1,
            historySequence: 2,
            origin         : 'local',
            records        : [
                {after: {score: 15}, before: {score: 10}, key: 1},
                {after: {name: 'Beta-1', score: 25}, before: {name: 'Beta', score: 20}, key: 2}
            ],
            seq  : 2,
            state: 'pending'
        });
        // Real IndexedDB entry 3 MUST preserve the inverted undo delta
        expect(r.reopenedEntries[2]).toMatchObject({
            action         : 'undo',
            historyCursor  : 0,
            historySequence: 2,
            origin         : 'history',
            records        : [
                {after: {score: 10}, before: {score: 15}, key: 1},
                {after: {name: 'Beta', score: 20}, before: {name: 'Beta-1', score: 25}, key: 2}
            ],
            seq  : 3,
            state: 'pending'
        });

        expect(r.loadedMeta).toMatchObject({
            historyCursor  : 0,
            historySequence: 2,
            journalHeadSeq : 3,
            recoveryId     : 'browser-recovery-1'
        });
        expect(r.hydratedState).toEqual({
            canRedo : true,
            canUndo : true,
            cursor  : 0,
            sequence: 2
        });

        // Cold-restart redo continued monotonically at seq 4 AND preserved original recoveryId lineage
        expect(r.afterRedoSeqs).toEqual([1, 2, 3, 4]);
        expect(r.afterRedoMeta).toMatchObject({
            journalHeadSeq : 4,
            recoveryId     : 'browser-recovery-1',
            snapshotHeadSeq: 4,
            snapshotStale  : false
        });
        expect(r.ackResult.ackedCount).toBe(2);
        expect(r.compactResult).toEqual({removedCount: 2, upToSeq: 2});
        expect(r.remainingSeqs).toEqual([3, 4])
    });

    test('persists no-history raw Turbo Mode deltas via config-owned IndexedDB connection across reopen', async ({page}) => {
        const dbName     = nextDbName('turbo');
        const pageErrors = [];

        page.on('pageerror', err => pageErrors.push(err.message));

        await page.goto(FIXTURE);
        await page.waitForSelector('#offline-journal-viewport', {state: 'attached'});

        await drive(page, {action: 'no-history-turbo', dbName});
        const r = await readReceipt(page);

        expect(pageErrors).toEqual([]);
        expect(r.row1StillRaw).toBe(true);
        expect(r.row2StillRaw).toBe(true);
        expect(r.threwOnInvalid).toBe(true);
        expect(r.entries).toHaveLength(2);

        expect(r.entries[0]).toMatchObject({
            action : 'edit',
            origin : 'local',
            records: [{after: {name: 'Morgan'}, before: {name: 'Blake'}, key: 1}],
            seq    : 1,
            state  : 'pending'
        });
        expect(r.entries[1]).toMatchObject({
            action : 'edit',
            origin : 'local',
            records: [
                {after: {score: 15}, before: {score: 10}, key: 1},
                {after: {name: 'Morgan', score: 25}, before: {name: 'Devon', score: 20}, key: 2}
            ],
            seq  : 2,
            state: 'pending'
        })
    });

    test('isolates pending writes, snapshots, and listener bindings across rebind orders in real IndexedDB', async ({page}) => {
        const dbName     = nextDbName('rebind-a');
        const dbNameB    = nextDbName('rebind-b');
        const pageErrors = [];

        page.on('pageerror', err => pageErrors.push(err.message));

        await page.goto(FIXTURE);
        await page.waitForSelector('#offline-journal-viewport', {state: 'attached'});

        await drive(page, {action: 'rebind-isolation', dbName, dbNameB});
        const r = await readReceipt(page);
        r.extraDbs?.forEach(name => createdDbs.push(name));

        expect(pageErrors).toEqual([]);
        expect(r.pendingAfterSwitch).toBe(1);
        expect(r.rowsA).toEqual(['A-Pending']);
        expect(r.rowsB).toEqual(['B-Single']);
        expect(r.snapAName).toBe('A-Pending');
        expect(r.snapBName).toBe('B-Single');
        expect(r.rowsC).toEqual(['C-Before-Switch']);
        expect(r.rowsD).toEqual(['D-From-Callback']);
        expect(r.rowsRawA).toEqual(['Raw-A-Pending']);
        expect(r.rowsRawB).toEqual(['Raw-B-Pending']);
        expect(r.snapCName).toBe('C-Before-Switch');
        expect(r.snapDName).toBe('D-From-Callback')
    });

    test('preserves commit order, compact floor, stale snapshot truth, listener isolation, and incomplete flush in real IndexedDB', async ({page}) => {
        const dbName     = nextDbName('failures');
        const pageErrors = [];

        page.on('pageerror', err => pageErrors.push(err.message));

        await page.goto(FIXTURE);
        await page.waitForSelector('#offline-journal-viewport', {state: 'attached'});

        await drive(page, {action: 'commit-order-and-failures', dbName});
        const r = await readReceipt(page);
        r.extraDbs?.forEach(name => createdDbs.push(name));

        expect(pageErrors).toEqual([]);

        for (const key of ['direct->direct', 'direct->batch', 'batch->direct', 'batch->batch']) {
            expect(r.orderResults[key], key).toEqual([
                {after: 'first',  before: 'Blake', seq: 1},
                {after: 'second', before: 'first', seq: 2}
            ])
        }

        expect(r.compactFailed).toBe(true);
        expect(r.nextFloorSeq).toEqual([3]);

        expect(r.staleFlushCode).toBe('NEO_OFFLINE_JOURNAL_FLUSH_INCOMPLETE');
        expect(r.staleSnap).toBeNull();
        expect(r.staleMeta).toMatchObject({
            historyCursor  : null,
            historySequence: null,
            journalHeadSeq : 2,
            recoveryId     : 'browser-stale-lineage',
            snapshotHeadSeq: 1,
            snapshotStale  : true
        });

        expect(r.listenerJournalErrors).toEqual([]);
        expect(r.listenerSnapCursor).toBe(0);
        expect(r.middleFlushCode).toBe('NEO_OFFLINE_JOURNAL_FLUSH_INCOMPLETE');
        expect(r.scoresAfterFail).toEqual([101, 103]);
        expect(r.scoresAfterRecovery).toEqual([101, 103, 104])
    })
});
