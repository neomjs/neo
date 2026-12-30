import {mkdtemp, rm}               from 'node:fs/promises';
import {createServer}              from 'node:http';
import {tmpdir}                    from 'node:os';
import path                        from 'node:path';
import {expect, test}              from '../../fixtures.mjs';
import {attachPageSharedAppWorker} from '../../sharedWorkerAppWorker.mjs';
import ReconciliationServer        from '../../util/ReconciliationServer.mjs';
import OrderData                   from '../../../../examples/grid/localFirstDesk/OrderData.mjs';

/**
 * @summary Persistent-context E2E durability suite for `examples/grid/localFirstDesk/`.
 *
 * Proves all five local-first acceptance scenarios end-to-end against real Chromium persistent profiles,
 * SharedWorkers, Data-worker IndexedDB, `Neo.data.StoreHistory`, `Neo.data.OfflineJournal`, `Neo.data.Outbox`,
 * `Neo.main.addon.FrameTelemetry`, and the ephemeral `ReconciliationServer`:
 * 1. Single-owner multi-window sharing & borrower-close lifecycle with strict Store/History/Journal identity.
 * 2. Genuine cold offline restart (`await context.close()` + fresh persistent context with `setOffline(true)`)
 *    plus post-restart Undo/Redo recovery without fabricating runtime `Symbol(internalId)` metadata.
 * 3. Applied-but-lost remote ACK idempotency (`appliedOpCount === 1`, zero duplicates, zero premature pending clear).
 * 4. Default `'reject-conflict'` policy safety preserving local edits and surfacing HTTP 409 conflicts cleanly.
 * 5. Honest Time-to-Usable, `localHydrate` journal replay, main-thread RAF p50/p95/max, and Long Task telemetry.
 */

const DESK_PATH             = '/examples/grid/localFirstDesk/index.html';
const SMALL_ROWS            = 200;
const FULL_ROWS             = OrderData.DEFAULT_ORDER_COUNT;
const TEST_VIEWPORT         = {width: 1440, height: 900};
const STATIC_SHELL_PREFIXES = ['/examples/grid/localFirstDesk/', '/src/', '/dist/', '/resources/', '/node_modules/'];
const STATIC_SHELL_EXT_RE   = /\.(?:html|mjs|js|css|svg|woff2?|ttf|png|ico)$/i;
const STATIC_SHELL_JSON_RE  = /(?:^|\/)(?:neo-config|theme-map)\.json$/i;

/**
 * @summary Returns true only for known static dev-shell asset GET requests on `origin`, rejecting
 * any data/API endpoint (e.g. `/rows/fresh.json`) so offline restart tests never proxy data traffic.
 * @param {import('@playwright/test').Request} request
 * @param {String}                             origin
 * @returns {Boolean}
 */
function isAllowedStaticShellRequest(request, origin) {
    if (request.method() !== 'GET') {
        return false
    }

    const url = new URL(request.url());

    if (url.origin !== origin) {
        return false
    }

    if (!STATIC_SHELL_PREFIXES.some(prefix => url.pathname.startsWith(prefix))) {
        return false
    }

    return STATIC_SHELL_EXT_RE.test(url.pathname) || STATIC_SHELL_JSON_RE.test(url.pathname)
}

/**
 * @summary Generates matching deterministic server baseline records for `ReconciliationServer` directly from
 * `OrderData.generateOrders(count)` so test fixtures never drift from the app's seed contract.
 * @param {Number} count
 * @returns {Object<String, Object>}
 */
function buildServerRecords(count) {
    const records = {};

    for (const row of OrderData.generateOrders(count)) {
        records[row.orderId] = {
            ...row,
            lineTotal: Math.round(row.quantity * row.unitPrice * 100) / 100
        }
    }

    return records
}

/**
 * @summary Launches a persistent Chromium context backed by `profile` using the project's E2E options and
 * records any uncaught `pageerror` raised on existing or popup pages.
 * @param {Object} params
 * @returns {Promise<{context: import('@playwright/test').BrowserContext, pageErrors: String[]}>}
 */
async function launchPersistent({baseURL, channel, headless, launchOptions, playwright, profile}) {
    const context = await playwright.chromium.launchPersistentContext(profile, {
              ...launchOptions,
              baseURL,
              channel,
              headless,
              viewport: TEST_VIEWPORT
          }),
          pageErrors = [],
          watchPage  = page => page.on('pageerror', error => pageErrors.push(error.message));

    context.pages().forEach(watchPage);
    context.on('page', watchPage);

    return {context, pageErrors}
}

/**
 * @summary Evaluates `fn(arg)` inside the page's live App SharedWorker and immediately detaches the CDP handle
 * so the worker is never held open past page or context teardown.
 * @param {import('@playwright/test').BrowserContext} context
 * @param {import('@playwright/test').Page} page
 * @param {Function} fn
 * @param {*} [arg]
 * @returns {Promise<*>}
 */
async function evalInAppWorker(context, page, fn, arg) {
    const browser = context.browser();

    expect(browser, 'persistent context exposes a browser handle for SharedWorker inspection').toBeTruthy();

    let handle = null;

    await expect.poll(async () => {
        handle = await attachPageSharedAppWorker({browser, page});
        return Boolean(handle)
    }, {timeout: 20000}).toBe(true);

    try {
        return await handle.evaluate(fn, arg)
    } finally {
        await handle.close()
    }
}

/**
 * @summary Waits until the Local-First Order Desk finishes seeding/hydrating `expectedRows` rows and renders row 1.
 * @param {import('@playwright/test').Page} page
 * @param {Number} expectedRows
 * @returns {Promise<void>}
 */
async function waitForDeskReady(page, expectedRows) {
    const formattedRows = new Intl.NumberFormat('en-US').format(expectedRows);

    await expect(metricValue(page, 'Time to usable (store load)')).toContainText(`ms · ${formattedRows} rows`, {timeout: 30000});
    await expect(orderCell(page, 'ORD-000001')).toBeVisible({timeout: 15000})
}

/**
 * @summary Returns the metric value locator paired with a telemetry bar label.
 * @param {import('@playwright/test').Page} page
 * @param {String} labelText
 * @returns {import('@playwright/test').Locator}
 */
function metricValue(page, labelText) {
    return page.locator('.local-desk-metric').filter({hasText: labelText}).locator('.local-desk-metric-value')
}

/**
 * @summary Returns the rendered locked-start Order cell locator for `orderId` inside `page`.
 * @param {import('@playwright/test').Page} page
 * @param {String} orderId
 * @returns {import('@playwright/test').Locator}
 */
function orderCell(page, orderId) {
    return page.locator('.neo-grid-cell[data-field="orderId"]').getByText(orderId, {exact: true})
}

/**
 * @summary Resolves the rendered center-body Quantity cell locator for `orderId` via the row's live `data-record-id`.
 * @param {import('@playwright/test').Page} page
 * @param {String} orderId
 * @returns {Promise<import('@playwright/test').Locator>}
 */
async function quantityCell(page, orderId) {
    const idCell = orderCell(page, orderId);

    await expect(idCell).toBeVisible({timeout: 15000});

    const recordId = await idCell.getAttribute('data-record-id');

    expect(recordId, `rendered orderId cell for ${orderId} carries data-record-id`).toBeTruthy();

    return page.locator(`.neo-grid-cell[data-field="quantity"][data-record-id="${recordId}"]`)
}

/**
 * @summary Double-clicks `orderId`'s Quantity cell, enters `nextQuantity`, commits via `Enter`, and waits for the
 * editor to unmount and the cell to display the updated quantity.
 * @param {import('@playwright/test').Page} page
 * @param {String} orderId
 * @param {Number} nextQuantity
 * @returns {Promise<void>}
 */
async function editQuantityCell(page, orderId, nextQuantity) {
    const cell   = await quantityCell(page, orderId),
          editor = page.locator('.neo-grid-editor'),
          input  = editor.locator('input');

    await expect(cell).toBeVisible({timeout: 15000});
    await cell.dblclick();
    await expect(input).toBeVisible({timeout: 10000});
    await input.focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(String(nextQuantity));
    await page.keyboard.press('Enter');
    await expect(editor).toHaveCount(0, {timeout: 10000});
    await expect(await quantityCell(page, orderId)).toContainText(String(nextQuantity), {timeout: 10000})
}

/**
 * @summary Waits until the Owner window's `OfflineJournal` has flushed all queued IndexedDB writes to disk.
 * @param {import('@playwright/test').BrowserContext} context
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{historyDepth: Number, pendingCount: Number}>}
 */
async function flushOfflineJournal(context, page) {
    return evalInAppWorker(context, page, async () => {
        const owner   = Object.values(globalThis.Neo?.apps || {}).find(app => app?.name === 'Neo.examples.grid.localFirstDesk'),
              store   = owner?.mainView?.getStateProvider?.()?.getStore?.('orders'),
              journal = store?.offlineJournal;

        if (!store || !journal) {
            throw new Error('Owner OrderStore or OfflineJournal not found in SharedWorker')
        }

        await journal.flush();

        const pending = await journal.getPendingEntries();

        return {
            historyDepth: store.history?.exportState?.()?.rows?.length ?? 0,
            pendingCount: pending.length
        }
    })
}

/**
 * @summary Reads the raw `records`, `journal`, and `meta` IndexedDB stores directly from the browser origin so tests
 * can assert on-disk durability and verify zero fabricated runtime internal IDs were persisted.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{journal: Object[], meta: Object[], recordCount: Number}>}
 */
async function readIndexedDbSnapshot(page) {
    return page.evaluate(({dbName, dbVersion}) => new Promise((resolve, reject) => {
        const request = indexedDB.open(dbName, dbVersion);

        request.onerror   = () => reject(request.error || new Error('IndexedDB open failed'));
        request.onsuccess = () => {
            const db  = request.result,
                  tx  = db.transaction(['records', 'journal', 'meta'], 'readonly'),
                  out = {journal: [], meta: [], recordCount: 0};

            const recCountReq = tx.objectStore('records').count(),
                  journalReq  = tx.objectStore('journal').getAll(),
                  metaReq     = tx.objectStore('meta').getAll();

            recCountReq.onsuccess = () => {
                out.recordCount = recCountReq.result
            };
            journalReq.onsuccess = () => {
                out.journal = journalReq.result
            };
            metaReq.onsuccess = () => {
                out.meta = metaReq.result
            };

            tx.oncomplete = () => {
                db.close();
                resolve(out)
            };
            tx.onerror = () => {
                db.close();
                reject(tx.error || new Error('IndexedDB transaction failed'))
            };
            tx.onabort = () => {
                db.close();
                reject(tx.error || new Error('IndexedDB transaction aborted'))
            }
        }
    }), {dbName: OrderData.DB_NAME, dbVersion: OrderData.DB_VERSION})
}

test.describe('Local-First Order Desk durability, cold restart, ACK-loss, conflict, and telemetry', () => {
    test('Scenario 1: single-owner multi-window sharing shares one Store/History/Journal and survives borrower close', async ({baseURL, channel, headless, launchOptions, playwright}) => {
        const profile = await mkdtemp(path.join(tmpdir(), 'neo-local-first-s1-'));
        let context, pageErrors;

        try {
            ({context, pageErrors} = await launchPersistent({baseURL, channel, headless, launchOptions, playwright, profile}));

            const ownerPage = context.pages()[0] || await context.newPage();

            await ownerPage.goto(`${DESK_PATH}?rows=${SMALL_ROWS}`);
            await waitForDeskReady(ownerPage, SMALL_ROWS);

            await expect(ownerPage.locator('.local-desk-role-badge')).toHaveText('Owner window');

            const [borrowerPage] = await Promise.all([
                ownerPage.waitForEvent('popup'),
                ownerPage.getByRole('button', {name: 'Open second window'}).click()
            ]);

            await expect(borrowerPage.locator('.local-desk-role-badge')).toHaveText('Linked window · Shared store', {timeout: 20000});
            await expect(await quantityCell(borrowerPage, 'ORD-000001')).toBeVisible({timeout: 15000});

            const identity = await evalInAppWorker(context, ownerPage, () => {
                const apps              = Object.values(globalThis.Neo?.apps || {}),
                      ownerApp          = apps.find(app => app?.name === 'Neo.examples.grid.localFirstDesk'),
                      borrowerApp       = apps.find(app => app?.name === 'LocalFirstDeskBorrower'),
                      ownerProvider     = ownerApp?.mainView?.getStateProvider?.(),
                      borrowerContainer = borrowerApp?.mainView?.items?.[0],
                      borrowerProvider  = borrowerContainer?.getStateProvider?.(),
                      ownerStore        = ownerProvider?.getStore?.('orders'),
                      borrowerStore     = borrowerProvider?.getStore?.('orders'),
                      instances         = [...(globalThis.Neo?.manager?.Instance?.map?.values?.() || [])],
                      countByClass      = name => instances.filter(item => item?.className === name && !item.isDestroyed).length;

                return {
                    borrowerHasOutbox  : Boolean(borrowerContainer?.controller?.outbox),
                    historyCount       : countByClass('Neo.data.StoreHistory'),
                    journalCount       : countByClass('Neo.data.OfflineJournal'),
                    orderStoreCount    : countByClass('Neo.examples.grid.localFirstDesk.OrderStore'),
                    outboxCount        : countByClass('Neo.data.Outbox'),
                    ownerHasOutbox     : Boolean(ownerApp?.mainView?.controller?.outbox),
                    parentLinked       : borrowerProvider?.parent === ownerProvider,
                    sameHistoryInstance: Boolean(ownerStore?.history) && ownerStore.history === borrowerStore?.history,
                    sameJournalInstance: Boolean(ownerStore?.offlineJournal) && ownerStore.offlineJournal === borrowerStore?.offlineJournal,
                    sameStoreInstance  : Boolean(ownerStore) && ownerStore === borrowerStore
                }
            });

            expect(identity, 'Borrower shares Owner Store/History/Journal with zero second DB or Outbox init').toEqual({
                borrowerHasOutbox  : false,
                historyCount       : 1,
                journalCount       : 1,
                orderStoreCount    : 1,
                outboxCount        : 1,
                ownerHasOutbox     : true,
                parentLinked       : true,
                sameHistoryInstance: true,
                sameJournalInstance: true,
                sameStoreInstance  : true
            });

            // Edit row 1 in Owner window -> reflects live in Borrower window.
            await editQuantityCell(ownerPage, 'ORD-000001', 77);
            await expect(await quantityCell(ownerPage, 'ORD-000001')).toHaveText('● 77');
            await expect(await quantityCell(borrowerPage, 'ORD-000001')).toHaveText('● 77', {timeout: 10000});

            // Edit row 2 in Borrower window -> reflects live in Owner window.
            await editQuantityCell(borrowerPage, 'ORD-000002', 88);
            await expect(await quantityCell(borrowerPage, 'ORD-000002')).toHaveText('● 88');
            await expect(await quantityCell(ownerPage, 'ORD-000002')).toHaveText('● 88', {timeout: 10000});
            await expect(ownerPage.locator('.local-desk-sync-pill')).toHaveText('2 Pending Offline');

            // Close Borrower window and verify Owner remains fully intact and editable.
            await borrowerPage.close();
            await expect.poll(() => context.pages().length).toBe(1);

            await expect(await quantityCell(ownerPage, 'ORD-000001')).toHaveText('● 77');
            await expect(await quantityCell(ownerPage, 'ORD-000002')).toHaveText('● 88');
            await editQuantityCell(ownerPage, 'ORD-000003', 99);
            await expect(ownerPage.locator('.local-desk-sync-pill')).toHaveText('3 Pending Offline');

            const flushed = await flushOfflineJournal(context, ownerPage);

            expect(flushed.pendingCount).toBe(3);
            expect(flushed.historyDepth).toBe(3);

            const postCloseOwner = await evalInAppWorker(context, ownerPage, () => {
                const owner = Object.values(globalThis.Neo?.apps || {}).find(app => app?.name === 'Neo.examples.grid.localFirstDesk'),
                      store = owner?.mainView?.getStateProvider?.()?.getStore?.('orders');

                return {
                    journalAlive: Boolean(store?.offlineJournal && !store.offlineJournal.isDestroyed),
                    outboxAlive : Boolean(owner?.mainView?.controller?.outbox && !owner.mainView.controller.outbox.isDestroyed),
                    storeAlive  : Boolean(store && !store.isDestroyed)
                }
            });

            expect(postCloseOwner, 'Owner store, journal, and outbox survive Borrower close intact').toEqual({
                journalAlive: true,
                outboxAlive : true,
                storeAlive  : true
            });
            expect(pageErrors, 'zero uncaught page errors in Scenario 1').toEqual([])
        } finally {
            await context?.close().catch(() => {});
            await rm(profile, {force: true, recursive: true})
        }
    });

    test('Scenario 2: genuine cold offline restart recovers edits and Undo/Redo from disk without Symbol(internalId) fabrication', async ({baseURL, channel, headless, launchOptions, playwright}) => {
        const profile     = await mkdtemp(path.join(tmpdir(), 'neo-local-first-s2-'));
        let   probeHits   = 0;
        const probeServer = createServer((req, res) => {
            probeHits++;
            res.writeHead(200, {
                'access-control-allow-origin': '*',
                'content-type'               : 'application/json'
            });
            res.end(JSON.stringify({hit: probeHits, path: req.url}))
        });
        let context1, context2, pageErrors1, pageErrors2, probeUrl;

        try {
            await new Promise(resolve => probeServer.listen(0, '127.0.0.1', resolve));
            probeUrl = `http://127.0.0.1:${probeServer.address().port}/rows/fresh.json`;

            const baseline = buildServerRecords(SMALL_ROWS),
                  origQty1 = baseline['ORD-000001'].quantity,
                  origQty2 = baseline['ORD-000002'].quantity,
                  nextQty1 = origQty1 === 71 ? 73 : 71,
                  nextQty2 = origQty2 === 84 ? 86 : 84;

            // --- Session 1: seed IndexedDB, make two edits, flush journal, and terminate Chromium completely ---
            ({context: context1, pageErrors: pageErrors1} = await launchPersistent({baseURL, channel, headless, launchOptions, playwright, profile}));

            const page1 = context1.pages()[0] || await context1.newPage();

            await page1.goto(`${DESK_PATH}?rows=${SMALL_ROWS}`);
            await waitForDeskReady(page1, SMALL_ROWS);

            // Positive online control: prove the reachable local data endpoint serves HTTP 200 before going offline.
            const onlineProbe = await page1.evaluate(async url => {
                const res = await fetch(url);
                return {ok: res.ok, status: res.status}
            }, probeUrl);

            expect(onlineProbe, 'reachable local data endpoint succeeded online as positive control').toEqual({
                ok    : true,
                status: 200
            });
            expect(probeHits, 'positive online control hit the local data endpoint once').toBe(1);

            await evalInAppWorker(context1, page1, () => {
                globalThis.__localFirstColdMarker = 'session-1-alive'
            });

            await editQuantityCell(page1, 'ORD-000001', nextQty1);
            await editQuantityCell(page1, 'ORD-000002', nextQty2);
            await expect(page1.locator('.local-desk-sync-pill')).toHaveText('2 Pending Offline');

            const flushed = await flushOfflineJournal(context1, page1);

            expect(flushed.pendingCount).toBe(2);
            expect(flushed.historyDepth).toBe(2);

            const diskBeforeRestart = await readIndexedDbSnapshot(page1);

            expect(diskBeforeRestart.recordCount).toBe(SMALL_ROWS);
            expect(diskBeforeRestart.journal.filter(entry => entry.state === 'pending')).toHaveLength(2);

            // Inspect persisted journal and history metadata to prove no runtime Symbol(internalId) leaked to disk.
            const serializedDisk = JSON.stringify({journal: diskBeforeRestart.journal, meta: diskBeforeRestart.meta});

            expect(serializedDisk).not.toContain('internalId');
            expect(serializedDisk).not.toContain('neo-record-');

            // Close every page and terminate the persistent Chromium process (killing SharedWorker + DataWorker).
            for (const openPage of context1.pages()) {
                await openPage.close()
            }

            await context1.close();
            context1 = null;

            // --- Session 2: cold restart fresh persistent Chromium context and hydrate offline (`setOffline(true)`) ---
            ({context: context2, pageErrors: pageErrors2} = await launchPersistent({baseURL, channel, headless, launchOptions, playwright, profile}));

            const page2       = context2.pages()[0] || await context2.newPage(),
                  origin      = new URL(baseURL).origin,
                  staticStart = performance.now();

            // Intercept ONLY allowlisted static dev-shell assets so dev ESM boots while offline;
            // abort every other request (including same-origin `/rows/*`) while `setOffline(true)` is active.
            await context2.setOffline(true);
            await context2.route('**/*', async route => {
                const req = route.request();

                if (!isAllowedStaticShellRequest(req, origin)) {
                    await route.abort('internetdisconnected');
                    return
                }

                const response = await fetch(req.url());
                const body     = Buffer.from(await response.arrayBuffer());
                const headers  = Object.fromEntries(response.headers.entries());

                await route.fulfill({body, headers, status: response.status})
            });

            await page2.goto(`${DESK_PATH}?rows=${SMALL_ROWS}`);
            const staticLoadMs = Math.round((performance.now() - staticStart) * 10) / 10;

            await waitForDeskReady(page2, SMALL_ROWS);

            const offlineCheck = await page2.evaluate(async ({sameOriginDataUrl, localProbeUrl}) => {
                let sameOriginDataBlocked = false,
                    localProbeBlocked     = false;

                try {
                    await fetch(sameOriginDataUrl)
                } catch {
                    sameOriginDataBlocked = true
                }

                try {
                    await fetch(localProbeUrl)
                } catch {
                    localProbeBlocked = true
                }

                return {localProbeBlocked, onLine: navigator.onLine, sameOriginDataBlocked}
            }, {localProbeUrl: probeUrl, sameOriginDataUrl: `${origin}/rows/fresh.json`});

            expect(offlineCheck, 'cold restart ran offline (navigator.onLine === false and both same-origin and local data endpoints blocked)').toEqual({
                localProbeBlocked    : true,
                onLine               : false,
                sameOriginDataBlocked: true
            });
            expect(probeHits, 'reachable local data endpoint received zero new requests while offline').toBe(1);

            const coldWorkerState = await evalInAppWorker(context2, page2, () => {
                const owner    = Object.values(globalThis.Neo?.apps || {}).find(app => app?.name === 'Neo.examples.grid.localFirstDesk'),
                      provider = owner?.mainView?.getStateProvider?.(),
                      store    = provider?.getStore?.('orders'),
                      rec1     = store?.get?.('ORD-000001'),
                      rec2     = store?.get?.('ORD-000002'),
                      history  = store?.history?.exportState?.();

                return {
                    canRedo         : Boolean(store?.history?.canRedo),
                    canUndo         : Boolean(store?.history?.canUndo),
                    coldMarker      : globalThis.__localFirstColdMarker ?? null,
                    historyHasIntId : JSON.stringify(history || {}).includes('internalId'),
                    historyRowCount : history?.rows?.length ?? 0,
                    qty1            : rec1?.quantity ?? null,
                    qty2            : rec2?.quantity ?? null,
                    replayDurationMs: provider?.getData?.('replayDurationMs'),
                    replayedOps     : provider?.getData?.('replayedOps'),
                    timeToUsableMs  : provider?.getData?.('timeToUsableMs')
                }
            });

            expect(coldWorkerState.coldMarker, 'SharedWorker restarted cold instead of surviving from Session 1').toBeNull();
            expect(coldWorkerState.qty1).toBe(nextQty1);
            expect(coldWorkerState.qty2).toBe(nextQty2);
            expect(coldWorkerState.replayedOps).toBe(2);
            expect(coldWorkerState.historyRowCount).toBe(2);
            expect(coldWorkerState.canUndo).toBe(true);
            expect(coldWorkerState.canRedo).toBe(false);
            expect(coldWorkerState.historyHasIntId).toBe(false);
            expect(coldWorkerState.timeToUsableMs).toBeGreaterThanOrEqual(0);
            expect(coldWorkerState.replayDurationMs).toBeGreaterThanOrEqual(0);

            await expect(await quantityCell(page2, 'ORD-000001')).toHaveText(`● ${nextQty1}`);
            await expect(await quantityCell(page2, 'ORD-000002')).toHaveText(`● ${nextQty2}`);
            await expect(page2.locator('.local-desk-sync-pill')).toHaveText('2 Pending Offline');
            await expect(metricValue(page2, 'Journal / Undo recovery')).toHaveText('2 replayed · 2 history steps');

            // Undo step 2 (ORD-000002 -> origQty2) and Undo step 1 (ORD-000001 -> origQty1) post-restart.
            const undoBtn = page2.getByRole('button', {name: 'Undo'}),
                  redoBtn = page2.getByRole('button', {name: 'Redo'});

            await expect(undoBtn).toBeEnabled();
            await expect(redoBtn).toBeDisabled();

            await undoBtn.click();
            await expect(await quantityCell(page2, 'ORD-000002')).toContainText(String(origQty2), {timeout: 10000});
            await expect(redoBtn).toBeEnabled();

            await undoBtn.click();
            await expect(await quantityCell(page2, 'ORD-000001')).toContainText(String(origQty1), {timeout: 10000});
            await expect(undoBtn).toBeDisabled();

            // Redo both steps post-restart and confirm both quantities return cleanly.
            await redoBtn.click();
            await expect(await quantityCell(page2, 'ORD-000001')).toContainText(String(nextQty1), {timeout: 10000});

            await redoBtn.click();
            await expect(await quantityCell(page2, 'ORD-000002')).toContainText(String(nextQty2), {timeout: 10000});
            await expect(redoBtn).toBeDisabled();

            const afterRedoStore = await evalInAppWorker(context2, page2, () => {
                const owner = Object.values(globalThis.Neo?.apps || {}).find(app => app?.name === 'Neo.examples.grid.localFirstDesk'),
                      store = owner?.mainView?.getStateProvider?.()?.getStore?.('orders');

                return {
                    qty1: store?.get?.('ORD-000001')?.quantity ?? null,
                    qty2: store?.get?.('ORD-000002')?.quantity ?? null
                }
            });

            expect(afterRedoStore).toEqual({qty1: nextQty1, qty2: nextQty2});
            expect(pageErrors1, 'zero uncaught page errors in Scenario 2 session 1').toEqual([]);
            expect(pageErrors2, 'zero uncaught page errors in Scenario 2 session 2').toEqual([]);

            console.log(JSON.stringify({
                scenario        : 'Scenario 2 — Cold Offline Restart',
                staticLoadMs,
                timeToUsableMs  : coldWorkerState.timeToUsableMs,
                replayDurationMs: coldWorkerState.replayDurationMs,
                replayedOps     : coldWorkerState.replayedOps,
                historyRowCount : coldWorkerState.historyRowCount
            }))
        } finally {
            await context1?.close().catch(() => {});
            await context2?.close().catch(() => {});
            await new Promise(resolve => probeServer.close(resolve));
            await rm(profile, {force: true, recursive: true})
        }
    });

    test('Scenario 3: applied-but-lost remote ACK retries idempotently across cold restart with appliedOpCount === 1', async ({baseURL, channel, headless, launchOptions, playwright}) => {
        const profile = await mkdtemp(path.join(tmpdir(), 'neo-local-first-s3-')),
              server  = new ReconciliationServer({records: buildServerRecords(SMALL_ROWS)});
        let context1, context2, pageErrors1, pageErrors2;

        try {
            await server.start();
            server.injectNextAckDrop();

            const syncParam = encodeURIComponent(server.url);

            // --- Session 1: edit row 1, sync with dropped ACK, keep network severed after drop, cold close ---
            ({context: context1, pageErrors: pageErrors1} = await launchPersistent({baseURL, channel, headless, launchOptions, playwright, profile}));

            // Once the first PATCH applies on the server and its socket drops, abort any backoff retry during Session 1
            // so the idempotent retry is forced to happen AFTER a real cold restart in Session 2.
            await context1.route(`${server.url}/**`, route => {
                if (server.appliedOpCount >= 1) {
                    return route.abort('internetdisconnected')
                }

                return route.continue()
            });

            const page1 = context1.pages()[0] || await context1.newPage();

            await page1.goto(`${DESK_PATH}?rows=${SMALL_ROWS}&syncUrl=${syncParam}`);
            await waitForDeskReady(page1, SMALL_ROWS);

            await editQuantityCell(page1, 'ORD-000001', 64);
            await expect(page1.locator('.local-desk-sync-pill')).toHaveText('1 Pending Offline');
            await flushOfflineJournal(context1, page1);

            await page1.getByRole('button', {name: 'Sync now'}).click();

            await expect.poll(() => server.appliedOpCount, {timeout: 15000}).toBe(1);

            const auditAfterDrop = server.getAuditLog();

            expect(auditAfterDrop).toHaveLength(1);
            expect(auditAfterDrop[0]).toMatchObject({
                ackDropped: true,
                key       : 'ORD-000001',
                outcome   : 'applied'
            });

            // Client MUST NOT prematurely clear pending count when the ACK was lost.
            await expect.poll(async () => evalInAppWorker(context1, page1, () => {
                const owner    = Object.values(globalThis.Neo?.apps || {}).find(app => app?.name === 'Neo.examples.grid.localFirstDesk'),
                      provider = owner?.mainView?.getStateProvider?.();

                return {
                    pendingCount: provider?.getData?.('pendingCount'),
                    syncState   : provider?.getData?.('syncState')
                }
            }), {timeout: 15000}).toEqual({pendingCount: 1, syncState: 'offline'});

            await expect(page1.locator('.local-desk-sync-pill')).toHaveText('1 Pending Offline');

            for (const openPage of context1.pages()) {
                await openPage.close()
            }

            await context1.close();
            context1 = null;

            // --- Session 2: cold restart online, flush Outbox, prove duplicate ACK settles with appliedOpCount === 1 ---
            ({context: context2, pageErrors: pageErrors2} = await launchPersistent({baseURL, channel, headless, launchOptions, playwright, profile}));

            const page2 = context2.pages()[0] || await context2.newPage();

            await page2.goto(`${DESK_PATH}?rows=${SMALL_ROWS}&syncUrl=${syncParam}`);
            await waitForDeskReady(page2, SMALL_ROWS);

            await expect(page2.locator('.local-desk-sync-pill')).toHaveText('1 Pending Offline');
            await expect(await quantityCell(page2, 'ORD-000001')).toHaveText('● 64');

            await page2.getByRole('button', {name: 'Sync now'}).click();

            await expect(page2.locator('.local-desk-sync-pill')).toHaveText('Synced', {timeout: 15000});
            await expect(await quantityCell(page2, 'ORD-000001')).toHaveText('64', {timeout: 10000});

            const auditAfterRetry = server.getAuditLog();

            expect(server.appliedOpCount, 'server applied the mutation exactly once across dropped ACK + cold restart').toBe(1);
            expect(auditAfterRetry).toHaveLength(2);
            expect(auditAfterRetry[0]).toMatchObject({ackDropped: true,  key: 'ORD-000001', outcome: 'applied'});
            expect(auditAfterRetry[1]).toMatchObject({ackDropped: false, key: 'ORD-000001', outcome: 'duplicate', opId: auditAfterRetry[0].opId});
            expect(server.records.get('ORD-000001').quantity).toBe(64);

            const postSyncJournal = await flushOfflineJournal(context2, page2);

            expect(postSyncJournal.pendingCount).toBe(0);
            expect(pageErrors1, 'zero uncaught page errors in Scenario 3 session 1').toEqual([]);
            expect(pageErrors2, 'zero uncaught page errors in Scenario 3 session 2').toEqual([])
        } finally {
            await context1?.close().catch(() => {});
            await context2?.close().catch(() => {});
            await server.close();
            await rm(profile, {force: true, recursive: true})
        }
    });

    test('Scenario 4: default reject-conflict policy preserves local edit and surfaces HTTP 409 conflict cleanly', async ({baseURL, channel, headless, launchOptions, playwright}) => {
        const profile = await mkdtemp(path.join(tmpdir(), 'neo-local-first-s4-')),
              server  = new ReconciliationServer({records: buildServerRecords(SMALL_ROWS)});
        let context, pageErrors;

        try {
            await server.start();

            const syncParam = encodeURIComponent(server.url);

            ({context, pageErrors} = await launchPersistent({baseURL, channel, headless, launchOptions, playwright, profile}));

            const page = context.pages()[0] || await context.newPage();

            await page.goto(`${DESK_PATH}?rows=${SMALL_ROWS}&syncUrl=${syncParam}`);
            await waitForDeskReady(page, SMALL_ROWS);

            await expect(page.getByRole('button', {name: /^Policy:/})).toHaveText('Policy: reject-conflict');

            // Local offline edit on ORD-000001.
            await editQuantityCell(page, 'ORD-000001', 55);
            await expect(page.locator('.local-desk-sync-pill')).toHaveText('1 Pending Offline');
            await flushOfflineJournal(context, page);

            // Concurrent remote mutation on the server before sync.
            server.mutateServerRecord('ORD-000001', {quantity: 120});

            await page.getByRole('button', {name: 'Sync now'}).click();

            const pill    = page.locator('.local-desk-sync-pill'),
                  receipt = page.locator('.local-desk-receipt');

            await expect(pill).toHaveText('Conflict', {timeout: 15000});
            await expect(pill).toHaveClass(/is-conflict/);
            await expect(receipt).toContainText("Conflict on ORD-000001 under 'reject-conflict' (server quantity: 120)");

            // Local edit MUST be preserved without silent loss, and server must not apply the conflicting edit.
            await expect(await quantityCell(page, 'ORD-000001')).toHaveText('● 55');
            expect(server.appliedOpCount).toBe(0);
            expect(server.records.get('ORD-000001').quantity).toBe(120);
            expect(server.getAuditLog()).toEqual([
                expect.objectContaining({ackDropped: false, key: 'ORD-000001', outcome: 'conflict'})
            ]);

            const pendingAfterConflict = await flushOfflineJournal(context, page);

            expect(pendingAfterConflict.pendingCount).toBe(1);
            expect(pageErrors, 'zero uncaught page errors in Scenario 4').toEqual([])
        } finally {
            await context?.close().catch(() => {});
            await server.close();
            await rm(profile, {force: true, recursive: true})
        }
    });

    test('Scenario 5: 50,000-row cold hydrate and interactive Grid scroll/edit report honest separate Time-to-Usable, RAF, and Long Task telemetry', async ({baseURL, channel, headless, launchOptions, playwright}, testInfo) => {
        const profile = await mkdtemp(path.join(tmpdir(), 'neo-local-first-s5-'));
        let context1, context2, pageErrors1, pageErrors2;

        try {
            // --- Session 1: seed full 50,000 rows once and persist one edit to exercise cold replay ---
            ({context: context1, pageErrors: pageErrors1} = await launchPersistent({baseURL, channel, headless, launchOptions, playwright, profile}));

            const page1 = context1.pages()[0] || await context1.newPage();

            await page1.goto(`${DESK_PATH}?rows=${FULL_ROWS}`);
            await waitForDeskReady(page1, FULL_ROWS);

            await editQuantityCell(page1, 'ORD-000001', 47);
            await flushOfflineJournal(context1, page1);

            for (const openPage of context1.pages()) {
                await openPage.close()
            }

            await context1.close();
            context1 = null;

            // --- Session 2: cold restart over 50,000 IndexedDB rows and collect real FrameTelemetry during scroll/edit ---
            ({context: context2, pageErrors: pageErrors2} = await launchPersistent({baseURL, channel, headless, launchOptions, playwright, profile}));

            const page2 = context2.pages()[0] || await context2.newPage();

            await page2.goto(`${DESK_PATH}?rows=${FULL_ROWS}`);
            await waitForDeskReady(page2, FULL_ROWS);
            await expect(await quantityCell(page2, 'ORD-000001')).toHaveText('● 47');

            // Jump to the 50,000th row and scroll back to exercise Grid virtualization under real RAF sampling.
            await page2.getByRole('button', {name: 'Jump to tail'}).click();
            await expect(page2.locator('.local-desk-receipt')).toContainText('Jumped to ORD-050000', {timeout: 15000});
            await expect(await quantityCell(page2, 'ORD-050000')).toBeVisible({timeout: 15000});

            await editQuantityCell(page2, 'ORD-050000', 91);

            // Wait until FrameTelemetry has sampled real main-thread RAF frames and rendered them in the telemetry bar.
            const rafMetric      = metricValue(page2, 'Main-thread RAF (p50 / p95 / max)'),
                  longTaskMetric = metricValue(page2, 'Long tasks (>50 ms)');

            await expect(rafMetric).toHaveText(/^\d+(?:\.\d+)? \/ \d+(?:\.\d+)? \/ \d+(?:\.\d+)? ms \(\d+ frames\)$/, {timeout: 15000});
            await expect(longTaskMetric).not.toHaveText(/^(Checking…|Unavailable)$/, {timeout: 15000});

            const rawTelemetry  = await page2.evaluate(() => globalThis.Neo?.main?.addon?.FrameTelemetry?.getSnapshot?.() || null),
                  workerMetrics = await evalInAppWorker(context2, page2, () => {
                      const owner    = Object.values(globalThis.Neo?.apps || {}).find(app => app?.name === 'Neo.examples.grid.localFirstDesk'),
                            provider = owner?.mainView?.getStateProvider?.();

                      return {
                          historyDepth    : provider?.getData?.('historyDepth'),
                          longTaskSummary : provider?.getData?.('longTaskSummary'),
                          rafSummary      : provider?.getData?.('rafSummary'),
                          replayDurationMs: provider?.getData?.('replayDurationMs'),
                          replayedOps     : provider?.getData?.('replayedOps'),
                          timeToUsableMs  : provider?.getData?.('timeToUsableMs'),
                          totalOrders     : provider?.getData?.('totalOrders')
                      }
                  });

            expect(rawTelemetry, 'Neo.main.addon.FrameTelemetry returned a live snapshot').toBeTruthy();
            expect(rawTelemetry.isSampling).toBe(true);
            expect(rawTelemetry.sampleCount).toBeGreaterThan(0);
            expect(rawTelemetry.raf.p50Ms).toBeGreaterThan(0);
            expect(rawTelemetry.raf.p95Ms).toBeGreaterThanOrEqual(rawTelemetry.raf.p50Ms);
            expect(rawTelemetry.raf.maxMs).toBeGreaterThanOrEqual(rawTelemetry.raf.p95Ms);
            expect(typeof rawTelemetry.longTasks.supported).toBe('boolean');

            if (rawTelemetry.longTasks.supported) {
                expect(rawTelemetry.longTasks.count).toBeGreaterThanOrEqual(0);
                expect(rawTelemetry.longTasks.totalBlockingMs).toBeGreaterThanOrEqual(0)
            }

            expect(workerMetrics.totalOrders).toBe(FULL_ROWS);
            expect(workerMetrics.replayedOps).toBe(1);
            expect(workerMetrics.historyDepth).toBe(2);
            expect(workerMetrics.timeToUsableMs).toBeGreaterThan(0);
            expect(workerMetrics.replayDurationMs).toBeGreaterThanOrEqual(0);
            expect(pageErrors1, 'zero uncaught page errors in Scenario 5 session 1').toEqual([]);
            expect(pageErrors2, 'zero uncaught page errors in Scenario 5 session 2').toEqual([]);

            const receipt = {
                rows            : FULL_ROWS,
                timeToUsableMs  : workerMetrics.timeToUsableMs,
                replayDurationMs: workerMetrics.replayDurationMs,
                replayedOps     : workerMetrics.replayedOps,
                historyDepth    : workerMetrics.historyDepth,
                raf             : rawTelemetry.raf,
                sampleCount     : rawTelemetry.sampleCount,
                totalFrames     : rawTelemetry.totalFrames,
                longTasks       : rawTelemetry.longTasks,
                renderedRaf     : workerMetrics.rafSummary,
                renderedLongTask: workerMetrics.longTaskSummary
            };

            console.log('LOCAL_FIRST_TELEMETRY_RECEIPT:', JSON.stringify(receipt));
            await testInfo.attach('local-first-telemetry-receipt', {
                body       : JSON.stringify(receipt, null, 2),
                contentType: 'application/json'
            })
        } finally {
            await context1?.close().catch(() => {});
            await context2?.close().catch(() => {});
            await rm(profile, {force: true, recursive: true})
        }
    })
});
