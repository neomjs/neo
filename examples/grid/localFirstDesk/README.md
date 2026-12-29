# Local-First Order Desk (`examples/grid/localFirstDesk/`)

A 2-minute live demonstration of Neo.mjs local-first persistence, single-owner multi-window SharedWorker state, Undo/Redo history recovery, idempotent Outbox reconciliation, and honest main-thread frame telemetry over `50,000`–`100,000` Turbo Mode Grid rows (`autoInitRecords: false`).

## 2-Minute Cold-Restart Offline Demo

1. **Launch in dev mode** (or `dist/production`):
   ```bash
   npm run server-start
   # Open http://localhost:8080/examples/grid/localFirstDesk/index.html
   # Optional: pass ?rows=100000 for 100k rows or ?syncUrl=http://127.0.0.1:4100/records/
   ```
   On first visit, the Owner window seeds `50,000` deterministic orders into browser IndexedDB (`neo-local-first-desk-v1`) inside the Data Worker (`workerExecution: 'data'`) and binds one shared `Neo.data.Store` + `Neo.data.StoreHistory` + `Neo.data.OfflineJournal` + `Neo.data.Outbox`.
2. **Open a Second Window (Single-Owner Multi-Window):**
   Click **Open second window**. Window 2 opens with `?borrower=1`, validates `Neo.bootingWindowId` and `nativeRoute`, and attaches strictly via `stateProvider: {parent: desk.getStateProvider()}` — never constructing a second `OrderStore`, `StoreHistory`, or `OfflineJournal`.
3. **Edit Offline Across Both Windows:**
   Disconnect the network (or leave the optional sync URL empty). Double-click any **Quantity** cell in Window 1 or Window 2 and enter a new quantity (`1..500`).
   - Both windows update instantaneously through the SharedWorker store.
   - The **Sync Status Pill** updates to `N Pending Offline`.
   - Click **Undo** / **Redo** from either window to verify shared `StoreHistory`.
4. **Close All Windows & Cold-Restart Offline:**
   Close Window 2 (verifying Window 1 keeps its store intact), then close Window 1 completely. Reopen `examples/grid/localFirstDesk/index.html` while still offline.
   - `Store#load()` hydrates the baseline rows from Data-worker IndexedDB, replays pending journal entries in ascending `seq` order, and restores `StoreHistory` Undo/Redo depth automatically.
   - Check the **Telemetry Bar** for honest measured **Time to usable** (full `Store#load()` wall time across Data-worker IndexedDB read + replay), the `localHydrate` journal replay duration (`replayDurationMs`) and `replayedOps`, and live main-thread `p50 / p95 / max` RAF frame intervals and Long Tasks from `Neo.main.addon.FrameTelemetry`.
5. **Reconcile & Observe Conflicts (Optional Local Server):**
   Point **Sync URL** at a local reconciliation endpoint (e.g. `test/playwright/util/ReconciliationServer.mjs`), select a conflict policy (`reject-conflict`, `server-wins`, or `client-wins`), and click **Sync now**. On HTTP `409 Conflict` under `reject-conflict`, the Sync Status Pill switches to **Conflict** with the conflicted order key and server baseline details.
