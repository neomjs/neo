import {setup} from '../../../../setup.mjs';

const appName = 'Neo.examples.grid.localFirstDesk';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import '../../../../../../src/manager/Instance.mjs';
import BorrowerContainer          from '../../../../../../examples/grid/localFirstDesk/BorrowerContainer.mjs';
import DeskView                   from '../../../../../../examples/grid/localFirstDesk/DeskView.mjs';
import MainContainer              from '../../../../../../examples/grid/localFirstDesk/MainContainer.mjs';
import MainContainerStateProvider from '../../../../../../examples/grid/localFirstDesk/MainContainerStateProvider.mjs';
import OrderData                  from '../../../../../../examples/grid/localFirstDesk/OrderData.mjs';
import OrderStore                 from '../../../../../../examples/grid/localFirstDesk/OrderStore.mjs';
import OfflineJournal             from '../../../../../../src/data/OfflineJournal.mjs';
import Pipeline                   from '../../../../../../src/data/Pipeline.mjs';
import RecordFactory              from '../../../../../../src/data/RecordFactory.mjs';
import ReconciliationServer       from '../../../../util/ReconciliationServer.mjs';

/**
 * @summary In-memory multi-store IndexedDB-compatible connection (`records`, `journal`, `meta`) with atomic
 * `runTransaction({storeNames})` support mirroring `Neo.data.connection.IndexedDB`.
 * @param {Object} [options={}]
 * @returns {Object}
 */
function createMemoryConnection(options={}) {
    const stores = new Map([
        [OrderData.RECORDS_STORE, new Map()],
        [OrderData.JOURNAL_STORE, new Map()],
        [OrderData.META_STORE,    new Map()]
    ]);
    const keyPaths = {
        [OrderData.JOURNAL_STORE]: 'seq',
        [OrderData.META_STORE]   : 'id',
        [OrderData.RECORDS_STORE]: 'orderId'
    };
    const stats = {createCalls: 0, readCalls: 0};

    if (Array.isArray(options.initialRecords)) {
        for (const rec of options.initialRecords) {
            stores.get(OrderData.RECORDS_STORE).set(rec.orderId, structuredClone(rec))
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
        dbName     : options.dbName || OrderData.DB_NAME,
        isDestroyed: false,
        stats,
        storeName  : OrderData.RECORDS_STORE,
        stores,
        async clear({storeName=OrderData.RECORDS_STORE}={}) {
            getStore(storeName).clear();
            return {cleared: true}
        },
        async create(params={}) {
            stats.createCalls++;
            return this.update(params)
        },
        async delete({all=false, key, keys, storeName=OrderData.RECORDS_STORE}={}) {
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
        async read({key, keys, storeName=OrderData.RECORDS_STORE}={}) {
            stats.readCalls++;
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
        async runTransaction({operation, storeName=OrderData.JOURNAL_STORE, storeNames=null}={}) {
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
                        map.set(k, copy);
                        return k
                    }
                }
            };

            const target = Array.isArray(storeNames)
                ? Object.fromEntries(list.map(name => [name, makeHandle(name)]))
                : makeHandle(list[0]);

            try {
                return await operation(target)
            } catch (error) {
                for (const [name, snap] of snapshots.entries()) {
                    const map = getStore(name);
                    map.clear();
                    for (const [k, v] of snap.entries()) {
                        map.set(k, v)
                    }
                }
                throw error
            }
        },
        async update({record, records, storeName=OrderData.RECORDS_STORE}={}) {
            const list    = Array.isArray(records) ? records : record !== undefined ? [record] : [];
            const map     = getStore(storeName);
            const keyPath = keyPaths[storeName] || 'id';
            const written = [];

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
 * @summary Builds a Pipeline backed by an in-memory multi-store connection for single-thread Playwright tests.
 * @param {Object} connection
 * @returns {Neo.data.Pipeline}
 */
function createMemoryPipeline(connection) {
    return Neo.create(Pipeline, {
        connection: null,
        async create(params) {
            return connection.create(params)
        },
        async delete(params) {
            return connection.delete(params)
        },
        async read(params) {
            return connection.read(params)
        },
        async update(params) {
            return connection.update(params)
        }
    })
}

test.describe('examples/grid/localFirstDesk single-owner multi-window, cold-restart, and conflict contract', () => {
    let owned, servers, originalApplyBodyCls, originalCurrentWorker, originalWindowConfigs;

    test.beforeEach(() => {
        owned                 = [];
        servers               = [];
        originalApplyBodyCls  = Neo.main.DomAccess.applyBodyCls;
        originalCurrentWorker = Neo.currentWorker;
        originalWindowConfigs = Neo.windowConfigs;

        Neo.main.DomAccess.applyBodyCls = () => {}
    });

    test.afterEach(async () => {
        for (const item of owned.reverse()) {
            if (item && !item.isDestroyed) {
                item.destroy()
            }
        }

        for (const server of servers.reverse()) {
            await server.close().catch(() => {})
        }

        Neo.main.DomAccess.applyBodyCls = originalApplyBodyCls;
        Neo.currentWorker               = originalCurrentWorker;
        Neo.windowConfigs               = originalWindowConfigs
    });

    /**
     * @summary Creates an Owner `MainContainer` wired to an in-memory multi-store IndexedDB double.
     * @param {Object} connection
     * @param {Object} [options={}]
     * @returns {Promise<Neo.examples.grid.localFirstDesk.MainContainer>}
     */
    const createOwnerDesk = async (connection, options={}) => {
        const windowId = options.windowId || 'win-owner-1';
        const rowCount = options.rowCount || 25;

        Neo.windowConfigs = {
            ...(Neo.windowConfigs || {}),
            [windowId]: {
                url: {search: `?rows=${rowCount}${options.syncUrl ? `&syncUrl=${encodeURIComponent(options.syncUrl)}` : ''}`}
            }
        };

        const pipeline = createMemoryPipeline(connection);
        const journal  = Neo.create(OfflineJournal, {
            connection,
            journalStoreName: OrderData.JOURNAL_STORE,
            metaStoreName   : OrderData.META_STORE,
            recordsStoreName: OrderData.RECORDS_STORE
        });

        owned.push(pipeline, journal);

        const owner = Neo.create(MainContainer, {
            appName,
            deskConfig   : {gridConfig: {responsiveLockPolicy: null}},
            stateProvider: {
                module: MainContainerStateProvider,
                stores: {
                    orders: {
                        module        : OrderStore,
                        offlineJournal: journal,
                        pipeline
                    }
                }
            },
            windowId,
            ...(options.extraConfig || {})
        });

        owned.push(owner);

        // Wait for initial hydrateOrSeedOrders() launched in onComponentConstructed to settle
        await expect.poll(() => owner.getStateProvider().getStore('orders').count, {timeout: 5000}).toBe(rowCount);
        return owner
    };

    test('OrderData produces deterministic Turbo-Mode rows and canonical multi-store IndexedDB schema', () => {
        const a = OrderData.generateOrders(50000);
        const b = OrderData.generateOrders(50000);

        expect(a).toHaveLength(50000);
        expect(a[0]).toEqual(b[0]);
        expect(a[0].orderId).toBe('ORD-000001');
        expect(a[49999].orderId).toBe('ORD-050000');

        const stores = OrderData.getObjectStores();
        expect(stores.map(s => s.name)).toEqual(['records', 'journal', 'meta']);
        expect(stores[0].keyPath).toBe('orderId');
        expect(stores[1].keyPath).toBe('seq');
        expect(stores[2].keyPath).toBe('id')
    });

    test('BorrowerContainer.resolveOwnerDesk validates nativeRoute, targetWindowId, owner appName, and departure', () => {
        const fakeMainView = {isDestroyed: false};
        const apps         = {
            'win-owner': {mainView: fakeMainView, name: BorrowerContainer.ownerAppName, windowId: 'win-owner'},
            'win-other': {mainView: fakeMainView, name: 'SomeOtherApp',                 windowId: 'win-other'}
        };

        // Valid route to live owner
        expect(BorrowerContainer.resolveOwnerDesk({
            apps,
            data            : {nativeRoute: {ownerWindowId: 'win-owner', targetWindowId: 'win-borrower'}},
            isWindowDeparted: () => false,
            windowId        : 'win-borrower'
        })).toEqual({desk: fakeMainView, ownerWindowId: 'win-owner'});

        // Target window mismatch refused
        expect(BorrowerContainer.resolveOwnerDesk({
            apps,
            data            : {nativeRoute: {ownerWindowId: 'win-owner', targetWindowId: 'win-other-target'}},
            isWindowDeparted: () => false,
            windowId        : 'win-borrower'
        })).toBeNull();

        // Departed owner refused
        expect(BorrowerContainer.resolveOwnerDesk({
            apps,
            data            : {nativeRoute: {ownerWindowId: 'win-owner', targetWindowId: 'win-borrower'}},
            isWindowDeparted: id => id === 'win-owner',
            windowId        : 'win-borrower'
        })).toBeNull();

        // Unrelated owner app refused
        expect(BorrowerContainer.resolveOwnerDesk({
            apps,
            data            : {nativeRoute: {ownerWindowId: 'win-other', targetWindowId: 'win-borrower'}},
            isWindowDeparted: () => false,
            windowId        : 'win-borrower'
        })).toBeNull()
    });

    test('single-owner multi-window contract: shared Store/History/Journal identity, zero second init, borrower close preserves owner, owner disconnect transitions borrower', async () => {
        const workerListeners = [];
        Neo.currentWorker = Object.assign(Object.create(originalCurrentWorker || {}), {
            getAddon        : async () => ({register: () => {}, unregister: () => {}}),
            insertThemeFiles: () => {},
            isSharedWorker  : true,
            isWindowDeparted: () => false,
            on(cfg) {
                workerListeners.push(cfg)
            },
            un(cfg) {
                const idx = workerListeners.findIndex(item => item.disconnect === cfg.disconnect && item.scope === cfg.scope);
                if (idx >= 0) workerListeners.splice(idx, 1)
            }
        });

        const connection = createMemoryConnection();
        const owner      = await createOwnerDesk(connection, {rowCount: 25, windowId: 'win-owner-1'});

        const ownerStore    = owner.getStateProvider().getStore('orders');
        const ownerGrid     = owner.getReference('grid');
        const readsBefore   = connection.stats.readCalls;
        const createsBefore = connection.stats.createCalls;

        // Turbo Mode preserved: untouched raw rows stay plain objects
        expect(ownerStore.autoInitRecords).toBe(false);
        expect(RecordFactory.isRecord(ownerStore._items[20])).toBe(false);
        expect(ownerGrid.store).toBe(ownerStore);

        // Mount Borrower window via parent StateProvider ONLY (no stores declared on borrower)
        const borrower1 = Neo.create(BorrowerContainer, {
            appName,
            deskConfig   : {gridConfig: {responsiveLockPolicy: null}},
            ownerWindowId: 'win-owner-1',
            stateProvider: {
                data  : {isBorrower: true, isDisconnected: false},
                parent: owner.getStateProvider()
            },
            windowId: 'win-borrower-1'
        });

        owned.push(borrower1);

        const borrower1Grid = borrower1.getReference('grid');

        // 1. Exact same Store / StoreHistory / OfflineJournal instances across both windows
        expect(borrower1Grid.store).toBe(ownerStore);
        expect(borrower1Grid.store.history).toBe(ownerStore.history);
        expect(borrower1Grid.store.offlineJournal).toBe(ownerStore.offlineJournal);

        // 2. Zero second initialization on borrower open
        expect(borrower1.controller.outbox).toBeNull();
        expect(connection.stats.readCalls).toBe(readsBefore);
        expect(connection.stats.createCalls).toBe(createsBefore);

        // 3. Edit made via Borrower updates Owner live + persists once to OfflineJournal + Undo/Redo shared
        const ownerViewRedraws    = [];
        const borrowerViewRedraws = [];
        const origOwnerCreate     = ownerGrid.view.createViewData.bind(ownerGrid.view);
        const origBorrowerCreate  = borrower1Grid.view.createViewData.bind(borrower1Grid.view);

        ownerGrid.view.createViewData    = (...args) => { ownerViewRedraws.push(args); return origOwnerCreate(...args) };
        borrower1Grid.view.createViewData = (...args) => { borrowerViewRedraws.push(args); return origBorrowerCreate(...args) };

        const ownerQtyCol    = ownerGrid.columns.get('quantity');
        const borrowerQtyCol = borrower1Grid.columns.get('quantity');
        const rec            = borrower1Grid.store.get('ORD-000001');
        const beforeQty      = rec.quantity;
        const nextQty        = beforeQty === 25 ? 30 : 25;

        rec.set({quantity: nextQty});
        await ownerStore.offlineJournal.flush();

        expect(ownerGrid.store.get('ORD-000001').quantity).toBe(nextQty);
        expect(ownerStore.offlineJournal.pendingCount).toBe(1);
        expect(ownerStore.pendingOrderIds.has('ORD-000001')).toBe(true);
        // Both Owner and Borrower grids received the shared pendingChange redraw
        expect(ownerViewRedraws.length).toBeGreaterThanOrEqual(1);
        expect(borrowerViewRedraws.length).toBeGreaterThanOrEqual(1);
        expect(ownerQtyCol.renderer({gridContainer: ownerGrid,        record: rec, value: nextQty})[0].text).toBe(`● ${nextQty}`);
        expect(borrowerQtyCol.renderer({gridContainer: borrower1Grid, record: rec, value: nextQty})[0].text).toBe(`● ${nextQty}`);
        expect(owner.getStateProvider().getData('canUndo')).toBe(true);
        expect(borrower1.getReference('undoButton').disabled).toBe(false);

        // Clearing pendingOrderIds (as on sync) redraws BOTH Owner and Borrower grids and drops the amber dot
        const ownerRedrawsBeforeClear    = ownerViewRedraws.length;
        const borrowerRedrawsBeforeClear = borrowerViewRedraws.length;
        ownerStore.setPendingOrderIds([]);
        expect(ownerViewRedraws.length).toBeGreaterThan(ownerRedrawsBeforeClear);
        expect(borrowerViewRedraws.length).toBeGreaterThan(borrowerRedrawsBeforeClear);
        expect(ownerQtyCol.renderer({gridContainer: ownerGrid,        record: rec, value: nextQty})[0].text).toBe(String(nextQty));
        expect(borrowerQtyCol.renderer({gridContainer: borrower1Grid, record: rec, value: nextQty})[0].text).toBe(String(nextQty));
        ownerStore.markOrderPending('ORD-000001');

        // Undo from Borrower reverts Owner's shared Store
        borrower1.controller.onUndoClick();
        await ownerStore.offlineJournal.flush();
        expect(ownerGrid.store.get('ORD-000001').quantity).toBe(beforeQty);
        expect(owner.getStateProvider().getData('canRedo')).toBe(true);

        // Redo from Owner re-applies cleanly
        owner.controller.onRedoClick();
        await ownerStore.offlineJournal.flush();
        expect(ownerGrid.store.get('ORD-000001').quantity).toBe(nextQty);

        // 4. Closing Borrower NEVER destroys Owner's Store, History, OfflineJournal, or Outbox
        borrower1.destroy();
        expect(Boolean(owner.isDestroyed)).toBe(false);
        expect(Boolean(ownerStore.isDestroyed)).toBe(false);
        expect(Boolean(ownerStore.history.isDestroyed)).toBe(false);
        expect(Boolean(ownerStore.offlineJournal.isDestroyed)).toBe(false);
        expect(Boolean(owner.controller.outbox.isDestroyed)).toBe(false);

        // 5. Opening a second Borrower and firing Owner departure transitions Borrower cleanly to disconnected cue
        const borrower2 = Neo.create(BorrowerContainer, {
            appName,
            deskConfig   : {gridConfig: {responsiveLockPolicy: null}},
            ownerWindowId: 'win-owner-1',
            stateProvider: {
                data  : {isBorrower: true, isDisconnected: false},
                parent: owner.getStateProvider()
            },
            windowId: 'win-borrower-2'
        });

        owned.push(borrower2);

        expect(borrower2.getReference('grid').hidden).toBe(false);
        expect(borrower2.getReference('disconnectedPanel').hidden).toBe(true);

        // Simulate SharedWorker window disconnect for Window 1
        for (const listener of [...workerListeners]) {
            listener.disconnect.call(listener.scope, {windowId: 'win-owner-1'})
        }

        expect(borrower2.stateProvider.parent).toBeNull();
        expect(borrower2.stateProvider.getData('isDisconnected')).toBe(true);
        expect(borrower2.getReference('grid').hidden).toBe(true);
        expect(borrower2.getReference('disconnectedPanel').hidden).toBe(false)
    });

    test('cold-restart offline hydration restores edited rows and Undo/Redo history intact', async () => {
        const connection = createMemoryConnection();

        // Session 1: boot, edit ORD-000002 offline, flush journal, tear down completely
        const session1 = await createOwnerDesk(connection, {rowCount: 20, windowId: 'win-s1'});
        const store1   = session1.getStateProvider().getStore('orders');
        const rec1     = store1.get('ORD-000002');
        const origQty  = rec1.quantity;
        const edited   = origQty === 44 ? 45 : 44;

        rec1.set({quantity: edited});
        await store1.offlineJournal.flush();
        session1.destroy();

        // Session 2: cold restart against the same IndexedDB connection
        const session2 = await createOwnerDesk(connection, {rowCount: 20, windowId: 'win-s2'});
        const store2   = session2.getStateProvider().getStore('orders');
        const sp2      = session2.getStateProvider();

        expect(store2.get('ORD-000002').quantity).toBe(edited);
        expect(sp2.getData('replayedOps')).toBe(1);
        expect(sp2.getData('historyDepth')).toBe(1);
        expect(sp2.getData('timeToUsableMs')).not.toBeNull();
        expect(sp2.getData('replayDurationMs')).not.toBeNull();
        expect(sp2.getData('canUndo')).toBe(true);
        expect(sp2.getData('pendingCount')).toBe(1);

        // Undo recovered from cold restart reverts cleanly back to baseline
        session2.controller.onUndoClick();
        expect(store2.get('ORD-000002').quantity).toBe(origQty)
    });

    test('Time to usable measures full store.load() wall time rather than only localHydrate replay time', async () => {
        const seed       = OrderData.generateOrders(15);
        const connection = createMemoryConnection({initialRecords: seed});
        const origRead   = connection.read.bind(connection);

        connection.read = async params => {
            const targetStore = params?.storeName ?? params?.params?.storeName ?? OrderData.RECORDS_STORE;

            if (targetStore === OrderData.RECORDS_STORE) {
                await new Promise(resolve => setTimeout(resolve, 60))
            }

            return origRead(params)
        };

        const owner = await createOwnerDesk(connection, {rowCount: 15, windowId: 'win-timing'});
        const sp    = owner.getStateProvider();

        await expect.poll(() => sp.getData('timeToUsableMs'), {timeout: 5000}).not.toBeNull();

        expect(sp.getData('timeToUsableMs')).toBeGreaterThanOrEqual(50);
        expect(sp.getData('replayDurationMs')).toBeLessThan(sp.getData('timeToUsableMs'));
        expect(sp.getData('lastReceipt')).toContain('journal replay');
        expect(owner.getReference('subtitleLabel').text).toContain('15 local orders')
    });

    test('Reset local DB clears edits, history, pending dots, and journal session cleanly and survives cold restart', async () => {
        const connection = createMemoryConnection();
        const owner      = await createOwnerDesk(connection, {rowCount: 20, windowId: 'win-reset-1'});
        const store      = owner.getStateProvider().getStore('orders');
        const sp         = owner.getStateProvider();
        const pill       = owner.getReference('syncStatusPill');

        const orig1 = store.get('ORD-000001').quantity;
        const orig2 = store.get('ORD-000002').quantity;

        store.get('ORD-000001').set({quantity: orig1 + 5});
        store.get('ORD-000002').set({quantity: orig2 + 7});
        await store.offlineJournal.flush();

        expect(pill.text).toBe('2 Pending Offline');
        expect(sp.getData('historyDepth')).toBe(2);
        expect(store.pendingOrderIds.size).toBe(2);

        // Invoke the real Reset local DB handler
        await owner.controller.onResetLocalDbClick();

        expect(sp.getData('lastReceipt')).not.toContain('Reset Local DB failed');
        expect(pill.text).toBe('Synced');
        expect(sp.getData('pendingCount')).toBe(0);
        expect(sp.getData('historyDepth')).toBe(0);
        expect(sp.getData('canUndo')).toBe(false);
        expect(sp.getData('canRedo')).toBe(false);
        expect(store.pendingOrderIds.size).toBe(0);
        expect(store.get('ORD-000001').quantity).toBe(orig1);
        expect(store.get('ORD-000002').quantity).toBe(orig2);

        // Next edit after reset cleanly records 1 Pending Offline with 1 history step
        const afterResetQty = orig1 + 11;
        store.get('ORD-000001').set({quantity: afterResetQty});
        await store.offlineJournal.flush();

        expect(pill.text).toBe('1 Pending Offline');
        expect(sp.getData('pendingCount')).toBe(1);
        expect(sp.getData('historyDepth')).toBe(1);

        owner.destroy();

        // Cold restart restores ONLY the post-reset edit (pre-reset edits and history remain gone)
        const restarted = await createOwnerDesk(connection, {rowCount: 20, windowId: 'win-reset-2'});
        const store2    = restarted.getStateProvider().getStore('orders');
        const sp2       = restarted.getStateProvider();

        expect(store2.get('ORD-000001').quantity).toBe(afterResetQty);
        expect(store2.get('ORD-000002').quantity).toBe(orig2);
        expect(sp2.getData('replayedOps')).toBe(1);
        expect(sp2.getData('historyDepth')).toBe(1);
        expect(sp2.getData('pendingCount')).toBe(1);
        expect(restarted.getReference('syncStatusPill').text).toBe('1 Pending Offline')
    });

    test('Sync Status Pill preserves Conflict and server quantity when Sync now is clicked after an auto-drained 409 Conflict', async () => {
        const seed   = OrderData.generateOrders(10);
        const server = new ReconciliationServer({
            records: Object.fromEntries(seed.map(row => [row.orderId, structuredClone(row)]))
        });

        await server.start();
        servers.push(server);

        const connection = createMemoryConnection({initialRecords: seed});
        const owner      = await createOwnerDesk(connection, {
            rowCount: 10,
            syncUrl : `${server.url}/records/`,
            windowId: 'win-conflict'
        });

        const store = owner.getStateProvider().getStore('orders');
        const sp    = owner.getStateProvider();
        const pill  = owner.getReference('syncStatusPill');

        // First sync attaches outbox.pipeline (visitor path: outbox now auto-drains subsequent edits)
        store.get('ORD-000001').set({quantity: 61});
        await store.offlineJournal.flush();
        await owner.controller.onSyncNowClick();

        expect(pill.text).toBe('Synced');
        expect(sp.getData('pendingCount')).toBe(0);

        // Mutate ORD-000002 concurrently on the server, then edit it locally -> auto-drain hits 409 Conflict
        server.mutateServerRecord('ORD-000002', {quantity: 99});
        store.get('ORD-000002').set({quantity: 77});
        await store.offlineJournal.flush();

        await expect.poll(() => sp.getData('hasConflict'), {timeout: 5000}).toBe(true);
        expect(pill.text).toBe('Conflict');
        expect(pill.cls).toContain('is-conflict');
        expect(sp.getData('lastReceipt')).toContain('server quantity: 99');
        expect(sp.getData('lastReceipt')).not.toContain('[object Object]');
        expect(sp.getData('lastReceipt')).not.toContain('Sync error [NEO_OUTBOX_CONFLICT]');

        // Pressing "Sync now" again while still under reject-conflict must NOT clear Conflict or overwrite receipt
        await owner.controller.onSyncNowClick();

        expect(sp.getData('hasConflict')).toBe(true);
        expect(pill.text).toBe('Conflict');
        expect(pill.cls).toContain('is-conflict');
        expect(sp.getData('lastReceipt')).toContain('server quantity: 99');

        // Cycle conflict policy to 'server-wins' and sync again -> resolves cleanly and clears pending dots
        owner.controller.onCycleConflictPolicyClick();
        expect(sp.getData('conflictPolicy')).toBe('server-wins');

        await owner.controller.onSyncNowClick();

        expect(sp.getData('hasConflict')).toBe(false);
        expect(sp.getData('pendingCount')).toBe(0);
        expect(store.pendingOrderIds.size).toBe(0);
        expect(pill.text).toBe('Synced');
        expect(store.get('ORD-000002').quantity).toBe(99)
    });

    test('DeskView supports declarative [mergeFrom] child customization and live set() updates without copying methods', () => {
        const view = Neo.create(DeskView, {
            appName,
            footerConfig: {
                text: 'Custom consumer footer'
            },
            gridConfig: {responsiveLockPolicy: null},
            isBorrower: false
        });

        owned.push(view);

        expect(view.getReference('scopeFooter').text).toBe('Custom consumer footer');

        view.set({isBorrower: true});
        expect(view.isBorrower).toBe(true);
        expect(view.getReference('scopeFooter').text).toBe('Custom consumer footer')
    })
});
