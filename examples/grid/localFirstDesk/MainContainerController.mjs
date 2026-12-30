import ComponentController from '../../../src/controller/Component.mjs';
import Fetch               from '../../../src/data/connection/Fetch.mjs';
import {generateUUID}      from '../../../src/util/UUID.mjs';
import OrderData           from './OrderData.mjs';
import Outbox              from '../../../src/data/Outbox.mjs';
import OutboxConflicts     from '../../../src/data/OutboxConflicts.mjs';
import Pipeline            from '../../../src/data/Pipeline.mjs';

const currencyFormatter = new Intl.NumberFormat('en-US', {
    currency             : 'USD',
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
    style                : 'currency'
});

const integerFormatter = new Intl.NumberFormat('en-US');

/**
 * @summary Coordinates local-first cold hydration, seed persistence, shared Undo/Redo, single-owner multi-window
 * pop-out, `Neo.data.Outbox` conflict policy and sync draining, and honest main-thread `FrameTelemetry` polling.
 *
 * When mounted inside Window 1 (Owner), initializes IndexedDB hydration/seeding once and owns the single
 * {@link Neo.data.Outbox} instance. When mounted inside Window 2 (Borrower), performs ZERO second store,
 * history, journal, or outbox initialization and delegates owner-scoped commands cleanly up the parent
 * `Neo.state.Provider` chain.
 *
 * @class Neo.examples.grid.localFirstDesk.MainContainerController
 * @extends Neo.controller.Component
 */
class MainContainerController extends ComponentController {
    /**
     * Telemetry polling interval in milliseconds.
     * @member {Number} telemetryPollMs=1000
     * @static
     */
    static telemetryPollMs = 1000

    static config = {
        /**
         * @member {String} className='Neo.examples.grid.localFirstDesk.MainContainerController'
         * @protected
         */
        className: 'Neo.examples.grid.localFirstDesk.MainContainerController'
    }

    /**
     * OrderStore instance subscribed to `pendingChange` so detach works even after borrower parent detachment.
     * @member {Neo.examples.grid.localFirstDesk.OrderStore|null} #boundPendingStore=null
     * @private
     */
    #boundPendingStore = null
    /**
     * Cleanup callbacks returned by `observeConfig` subscriptions on the owner Outbox.
     * @member {Function[]} #configObservers=[]
     * @private
     */
    #configObservers = []
    /**
     * Last `localHydrate` summary emitted during the active `hydrateOrSeedOrders()` pass.
     * @member {Object|null} #lastHydrateSummary=null
     * @private
     */
    #lastHydrateSummary = null
    /**
     * Single owner `Neo.data.Outbox` draining persisted OfflineJournal mutations on Window 1.
     * @member {Neo.data.Outbox|null} outbox=null
     * @protected
     */
    outbox = null
    /**
     * Active `setInterval` handle polling main-thread `FrameTelemetry` snapshots.
     * @member {*|null} #telemetryTimer=null
     * @private
     */
    #telemetryTimer = null

    /**
     * @summary Wires the Owner window's single `Outbox` and store/history/journal listeners once.
     * @protected
     */
    attachOwnerLifecycle() {
        let me      = this,
            store   = me.getStore('orders'),
            history = store?.history,
            journal = store?.offlineJournal;

        if (!store) {
            return
        }

        store.on({
            load             : me.onStoreLoad,
            localHydrate     : me.onLocalHydrate,
            localHydrateError: me.onLocalHydrateError,
            recordChange     : me.onStoreRecordChange,
            scope            : me
        });

        history?.on({
            stateChange: me.onHistoryStateChange,
            scope      : me
        });

        journal?.on({
            entriesAcked  : me.onJournalMutation,
            entryPersisted: me.onJournalMutation,
            journalError  : me.onJournalError,
            scope         : me
        });

        let syncUrl = me.getRequestedSyncUrl();

        if (syncUrl) {
            me.getStateProvider().setData({syncUrl})
        }

        if (journal && !me.outbox) {
            let outbox = Neo.create(Outbox, {
                conflictPolicy  : me.getStateProvider().getData('conflictPolicy') || 'reject-conflict',
                journal,
                recordsStoreName: OrderData.RECORDS_STORE,
                store
            });

            outbox.on({
                conflict   : me.onOutboxConflict,
                entrySynced: me.onOutboxEntrySynced,
                syncError  : me.onOutboxSyncError,
                scope      : me
            });

            me.#configObservers.push(
                me.observeConfig(outbox, 'pendingCount', value => {
                    if (!me.isDestroyed && !me.component?.isDestroyed) {
                        me.getStateProvider().setData({pendingCount: value})
                    }
                }),
                me.observeConfig(outbox, 'syncState', value => {
                    if (!me.isDestroyed && !me.component?.isDestroyed) {
                        me.getStateProvider().setData({syncState: value})
                    }
                })
            );

            me.outbox = outbox
        }

        me.syncHistoryState()
    }

    /**
     * @summary Applies an optional remote sync endpoint URL to the owner Outbox pipeline.
     * @param {String} syncUrl Target reconciliation base URL
     * @protected
     */
    configureOutboxPipeline(syncUrl) {
        let me     = this,
            outbox = me.outbox;

        if (!outbox || outbox.isDestroyed) {
            return
        }

        let normalized = syncUrl.endsWith('/') ? syncUrl : `${syncUrl}/`;

        if (outbox.pipeline?.connection?.url === normalized) {
            return
        }

        outbox.pipeline = Neo.create(Pipeline, {
            connection: {
                module: Fetch,
                url   : normalized
            }
        })
    }

    /**
     * @summary Detaches listeners, stops main-thread FrameTelemetry sampling, and destroys the owned Outbox.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.stopTelemetryPolling();

        for (const cleanup of me.#configObservers) {
            cleanup?.()
        }

        me.#configObservers = [];

        if (me.#boundPendingStore && !me.#boundPendingStore.isDestroyed) {
            me.#boundPendingStore.un({
                pendingChange: me.onStorePendingChange,
                scope        : me
            })
        }

        me.#boundPendingStore = null;

        if (!me.isBorrower()) {
            let store = me.getStore('orders');

            store?.un({
                load             : me.onStoreLoad,
                localHydrate     : me.onLocalHydrate,
                localHydrateError: me.onLocalHydrateError,
                recordChange     : me.onStoreRecordChange,
                scope            : me
            });

            store?.history?.un({
                stateChange: me.onHistoryStateChange,
                scope      : me
            });

            store?.offlineJournal?.un({
                entriesAcked  : me.onJournalMutation,
                entryPersisted: me.onJournalMutation,
                journalError  : me.onJournalError,
                scope         : me
            });

            if (me.outbox && !me.outbox.isDestroyed) {
                me.outbox.un({
                    conflict   : me.onOutboxConflict,
                    entrySynced: me.onOutboxEntrySynced,
                    syncError  : me.onOutboxSyncError,
                    scope      : me
                });
                me.outbox.destroy()
            }

            me.outbox = null
        }

        super.destroy(...args)
    }

    /**
     * @summary Formats a `FrameTelemetry` snapshot into honest RAF and Long Task strings without fabricating zeroes.
     * @param {Object|null} snapshot Snapshot from `Neo.main.addon.FrameTelemetry#getSnapshot`
     * @returns {{longTaskSummary: String, rafSummary: String}}
     * @protected
     */
    formatTelemetrySnapshot(snapshot) {
        if (!snapshot) {
            return {
                longTaskSummary: 'Unavailable',
                rafSummary     : 'Unavailable'
            }
        }

        let {longTasks, raf, sampleCount} = snapshot,
            rafSummary                    = sampleCount > 0 && raf?.p50Ms !== null
                ? `${raf.p50Ms} / ${raf.p95Ms} / ${raf.maxMs} ms (${sampleCount} frames)`
                : 'Measuring…',
            longTaskSummary               = !longTasks?.supported
                ? 'Unsupported in browser'
                : longTasks.count > 0
                    ? `${longTasks.count} (max ${longTasks.maxDurationMs} ms · TBT ${longTasks.totalBlockingMs} ms)`
                    : '0 observed';

        return {longTaskSummary, rafSummary}
    }

    /**
     * @summary Resolves the Owner window's controller from either Owner (`this`) or a connected Borrower.
     * @returns {Neo.examples.grid.localFirstDesk.MainContainerController|null}
     * @protected
     */
    getOwnerController() {
        let me = this;

        if (!me.isBorrower()) {
            return me
        }

        return me.getStateProvider()?.parent?.component?.controller || null
    }

    /**
     * @summary Parses an optional `?rows=` URL query parameter within `[1, MAX_ORDER_COUNT]`.
     * @returns {Number}
     * @protected
     */
    getRequestedRowCount() {
        let config = Neo.windowConfigs?.[this.windowId] || Neo.config,
            params = new URLSearchParams(config?.url?.search || ''),
            raw    = Number(params.get('rows'));

        if (Number.isFinite(raw) && raw >= 1) {
            return Math.min(OrderData.MAX_ORDER_COUNT, Math.floor(raw))
        }

        return OrderData.DEFAULT_ORDER_COUNT
    }

    /**
     * @summary Reads an optional `?syncUrl=` URL query parameter for local reconciliation testing.
     * @returns {String}
     * @protected
     */
    getRequestedSyncUrl() {
        let config = Neo.windowConfigs?.[this.windowId] || Neo.config,
            params = new URLSearchParams(config?.url?.search || '');

        return params.get('syncUrl')?.trim() || ''
    }

    /**
     * @summary Hydrates existing orders from Data-worker IndexedDB via `store.load()`, seeding deterministic rows once
     * on a brand-new database so subsequent cold restarts hydrate offline automatically, and records wall-clock
     * Time-to-Usable around the full `store.load()` call separately from `localHydrate` journal replay duration.
     * @returns {Promise<void>}
     */
    async hydrateOrSeedOrders() {
        let me    = this,
            store = me.getStore('orders'),
            now   = () => typeof performance?.now === 'function' ? performance.now() : Date.now();

        if (!store || store.isDestroyed || me.isBorrower()) {
            return
        }

        try {
            me.#lastHydrateSummary = null;

            let loadStart = now();

            await store.load({storeName: OrderData.RECORDS_STORE});

            if (me.isDestroyed || store.isDestroyed) {
                return
            }

            if (store.count === 0) {
                let rowCount = me.getRequestedRowCount(),
                    rows     = OrderData.generateOrders(rowCount);

                await store.pipeline.create({
                    records  : rows,
                    storeName: OrderData.RECORDS_STORE
                });

                if (me.isDestroyed || store.isDestroyed) {
                    return
                }

                me.#lastHydrateSummary = null;
                loadStart              = now();

                await store.load({storeName: OrderData.RECORDS_STORE});

                if (me.isDestroyed || store.isDestroyed) {
                    return
                }
            }

            let timeToUsableMs = Math.round(Math.max(0, now() - loadStart) * 10) / 10,
                hydrateSummary = me.#lastHydrateSummary,
                replayMs       = hydrateSummary ? Math.round(hydrateSummary.durationMs * 10) / 10 : 0,
                replayedOps    = hydrateSummary?.replayedOps ?? 0,
                historyDepth   = hydrateSummary?.historyDepth ?? 0,
                recordCount    = store.count;

            await me.refreshPendingOrderIds();

            if (me.isDestroyed || me.component?.isDestroyed) {
                return
            }

            let pendingCount = store.offlineJournal?.pendingCount ?? 0;

            me.getStateProvider().setData({
                historyDepth,
                hydrateDurationMs: timeToUsableMs,
                lastReceipt      : replayedOps > 0
                    ? `Cold loaded ${integerFormatter.format(recordCount)} orders in ${timeToUsableMs.toFixed(1)} ms (journal replay ${replayMs.toFixed(1)} ms) · Replayed ${replayedOps} pending offline ${replayedOps === 1 ? 'edit' : 'edits'} · Restored ${historyDepth} Undo/Redo ${historyDepth === 1 ? 'step' : 'steps'}. Double-click any Quantity cell to edit.`
                    : `Loaded ${integerFormatter.format(recordCount)} orders from IndexedDB in ${timeToUsableMs.toFixed(1)} ms (journal replay ${replayMs.toFixed(1)} ms). Double-click any Quantity cell to edit offline.`,
                pendingCount,
                replayDurationMs: replayMs,
                replayedOps,
                timeToUsableMs,
                totalOrders     : recordCount
            });

            me.syncHistoryState()
        } catch (error) {
            if (!me.isDestroyed && !me.component?.isDestroyed) {
                me.getStateProvider().setData({
                    lastReceipt: `Local IndexedDB load failed: ${error?.message || String(error)}`
                })
            }
        }
    }

    /**
     * @summary Returns true when this controller is attached to a linked borrower container rather than the Owner.
     * @returns {Boolean}
     * @protected
     */
    isBorrower() {
        return Boolean(this.component?.isBorrower)
    }

    /**
     * @summary Initializes owner hydration/outbox lifecycle (Window 1 only) and starts main-thread FrameTelemetry.
     */
    onComponentConstructed() {
        super.onComponentConstructed();

        let me    = this,
            store = me.getStore('orders');

        if (store) {
            me.#boundPendingStore = store;
            store.on({
                pendingChange: me.onStorePendingChange,
                scope        : me
            })
        }

        if (!me.isBorrower()) {
            me.attachOwnerLifecycle();
            me.hydrateOrSeedOrders()
        }

        me.startTelemetryPolling();
        me.syncThemeButton()
    }

    /**
     * @summary Cycles the owner Outbox's HTTP `409 Conflict` resolution policy across built-in policies.
     */
    onCycleConflictPolicyClick() {
        let owner = this.getOwnerController();

        if (!owner) {
            return
        }

        let policies = OutboxConflicts.conflictPolicies,
            current  = owner.getStateProvider().getData('conflictPolicy'),
            next     = policies[(policies.indexOf(current) + 1) % policies.length];

        if (owner.outbox && !owner.outbox.isDestroyed) {
            owner.outbox.conflictPolicy = next
        }

        owner.getStateProvider().setData({
            conflictPolicy: next,
            lastReceipt   : `Outbox 409 Conflict policy set to '${next}'.`
        })
    }

    /**
     * @summary Updates reactive Undo/Redo availability and history depth after any StoreHistory step.
     */
    onHistoryStateChange() {
        this.syncHistoryState()
    }

    /**
     * @summary Surfaces storage write errors from `OfflineJournal` in the live receipt banner.
     * @param {Object} data
     * @param {Error}  data.error
     * @param {String} data.operation
     */
    onJournalError({error, operation}) {
        let me = this;

        if (me.isDestroyed || me.component?.isDestroyed) {
            return
        }

        me.getStateProvider().setData({
            lastReceipt: `Offline journal ${operation} failed: ${error?.message || String(error)}`
        })
    }

    /**
     * @summary Keeps reactive pending offline edit counts synchronized with `OfflineJournal`.
     * @param {Object} data
     * @param {Number} data.pendingCount
     */
    onJournalMutation({pendingCount}) {
        let me = this;

        if (me.isDestroyed || me.component?.isDestroyed) {
            return
        }

        me.refreshPendingOrderIds();
        me.getStateProvider().setData({pendingCount})
    }

    /**
     * @summary Scrolls the active window's Grid directly to the tail order row (`ORD-050000` / last row).
     */
    onJumpTailClick() {
        let me    = this,
            grid  = me.getReference('grid'),
            store = me.getStore('orders');

        if (!grid || !store || store.count === 0) {
            return
        }

        let targetIndex = store.count - 1,
            record      = store.getAt(targetIndex);

        if (!record) {
            return
        }

        grid.view.scrollByRows(targetIndex, 0);

        if (grid.view.selectionModel?.selectsCells) {
            grid.view.selectionModel.select(grid.view.getLogicalCellId(record, 'quantity'))
        }

        grid.view.focus?.();

        let owner = me.getOwnerController();

        owner?.getStateProvider().setData({
            lastReceipt: `Jumped to ${record.orderId} (row ${integerFormatter.format(targetIndex + 1)} of ${integerFormatter.format(store.count)}).`
        })
    }

    /**
     * @summary Captures measured `localHydrate` journal replay duration, replayed op count, and recovered history depth.
     * @param {Object} data
     * @param {Number} data.durationMs
     * @param {Number} data.historyDepth
     * @param {Number} data.recordCount
     * @param {Number} data.replayedOps
     */
    onLocalHydrate({durationMs, historyDepth, recordCount, replayedOps}) {
        let me = this;

        if (me.isDestroyed || me.component?.isDestroyed) {
            return
        }

        let replayMs = Math.round(durationMs * 10) / 10;

        me.#lastHydrateSummary = {durationMs, historyDepth, recordCount, replayedOps};

        me.getStateProvider().setData({
            historyDepth,
            replayDurationMs: replayMs,
            replayedOps,
            totalOrders     : recordCount
        });

        me.syncHistoryState()
    }

    /**
     * @summary Reports local hydration errors honestly in the status banner.
     * @param {Object} data
     * @param {Error}  data.error
     * @param {String} data.operation
     */
    onLocalHydrateError({error, operation}) {
        let me = this;

        if (me.isDestroyed || me.component?.isDestroyed) {
            return
        }

        me.getStateProvider().setData({
            lastReceipt: `Local hydration (${operation}) error: ${error?.message || String(error)}`
        })
    }

    /**
     * @summary Opens a linked Borrower window that inherits Window 1's StateProvider without creating a second Store.
     * @returns {Promise<void>}
     */
    async onOpenSecondWindowClick() {
        let me = this;

        if (me.isBorrower() || me.isDestroyed) {
            return
        }

        let BorrowerContainer = (await import('./BorrowerContainer.mjs')).default,
            opened            = await BorrowerContainer.openWindow(me.component);

        if (!me.isDestroyed && !me.component?.isDestroyed) {
            me.getStateProvider().setData({
                lastReceipt: opened
                    ? 'Opened linked second window sharing Window 1’s live order store, Undo/Redo history, and offline journal. Double-click any Quantity cell to edit.'
                    : 'Second window could not open (browser popup blocked or SharedWorkers disabled).'
            })
        }
    }

    /**
     * @summary Surfaces Outbox `409 Conflict` outcomes clearly on the Sync Status Pill and receipt banner.
     * @param {Object}      data
     * @param {Array}       data.conflictedKeys
     * @param {String}      data.policy
     * @param {String}      data.resolution
     * @param {Object|null} data.serverRecord
     */
    onOutboxConflict({conflictedKeys, policy, resolution, serverRecord}) {
        let me = this;

        if (me.isDestroyed || me.component?.isDestroyed) {
            return
        }

        let keyLabel = Array.isArray(conflictedKeys) && conflictedKeys.length
                ? conflictedKeys.join(', ')
                : 'record',
            detail   = serverRecord?.quantity !== undefined
                ? ` (server quantity: ${serverRecord.quantity})`
                : '',
            rejected = resolution === 'reject-conflict';

        me.getStateProvider().setData({
            conflictDetail: rejected ? `${keyLabel}${detail}` : '',
            hasConflict   : rejected,
            lastReceipt   : rejected
                ? `Conflict on ${keyLabel} under '${policy}'${detail}. Switch policy or resolve on the server, then click Sync Now.`
                : `Resolved 409 Conflict on ${keyLabel} via '${resolution}'${detail}.`
        })
    }

    /**
     * @summary Clears conflict state and compacts acknowledged entries after an Outbox journal entry syncs.
     * @param {Object}   data
     * @param {Object[]} data.receipts
     */
    onOutboxEntrySynced({receipts}) {
        let me = this;

        if (me.isDestroyed || me.component?.isDestroyed) {
            return
        }

        let store = me.getStore('orders');

        store?.offlineJournal?.compact().catch(() => {});
        me.refreshPendingOrderIds();

        me.getStateProvider().setData({
            conflictDetail: '',
            hasConflict   : false,
            lastReceipt   : `Synced ${receipts?.length || 1} record ${(receipts?.length || 1) === 1 ? 'update' : 'updates'} cleanly via Outbox.`
        })
    }

    /**
     * @summary Reports terminal or transport Outbox sync errors without hiding conflict state.
     * @param {Object}      data
     * @param {String}      data.code
     * @param {*}           data.error
     * @param {Number|null} data.status
     */
    onOutboxSyncError({code, error, status}) {
        let me = this;

        if (me.isDestroyed || me.component?.isDestroyed) {
            return
        }

        if (code === 'NEO_OUTBOX_CONFLICT' || code === 'CONFLICT') {
            me.getStateProvider().setData({hasConflict: true});
            return
        }

        let statusText = status ? ` (HTTP ${status})` : '',
            detail     = error?.message
                || error?.statusText
                || error?.data?.error
                || (typeof error === 'string' ? error : JSON.stringify(error));

        me.getStateProvider().setData({
            lastReceipt: `Sync error [${code}]${statusText}: ${detail}`
        })
    }

    /**
     * @summary Re-applies the next undone step on the shared `StoreHistory`.
     */
    onRedoClick() {
        let store  = this.getStore('orders'),
            result = store?.history?.redo();

        if (result?.status === 'committed') {
            let owner = this.getOwnerController();

            owner?.syncHistoryState();
            owner?.getStateProvider().setData({
                lastReceipt: 'Redid last undone edit on the shared OrderStore.'
            })
        }
    }

    /**
     * @summary Clears all IndexedDB stores (`records`, `journal`, `meta`), resets history/outbox state, and re-seeds.
     * @returns {Promise<void>}
     */
    async onResetLocalDbClick() {
        let me = this;

        if (me.isBorrower() || me.isDestroyed) {
            return
        }

        let store   = me.getStore('orders'),
            journal = store?.offlineJournal;

        if (!store || store.isDestroyed) {
            return
        }

        let outboxWasActive = Boolean(me.outbox && !me.outbox.isDestroyed);

        if (outboxWasActive) {
            me.outbox.pause()
        }

        try {
            if (journal && !journal.isDestroyed) {
                await journal.flush().catch(() => {})
            }

            await store.pipeline.delete({all: true, storeName: OrderData.RECORDS_STORE});

            if (journal?.connection) {
                await journal.connection.clear({storeName: OrderData.JOURNAL_STORE});
                await journal.connection.clear({storeName: OrderData.META_STORE})
            }

            if (store.history && !store.history.isDestroyed) {
                store.history.hydrateState({
                    cursor  : -1,
                    depth   : store.history.depth,
                    rows    : [],
                    sequence: 0,
                    version : 1
                })
            }

            store.setPendingOrderIds?.([]);
            store.clear();

            if (journal && !journal.isDestroyed) {
                journal.recoveryId = generateUUID();
                await journal.getPendingEntries()
            }

            if (outboxWasActive && me.outbox && !me.outbox.isDestroyed) {
                me.outbox.journal = null;
                me.outbox.journal = journal;
                me.outbox.resume()
            }

            if (!me.isDestroyed && !me.component?.isDestroyed) {
                me.getStateProvider().setData({
                    canRedo       : false,
                    canUndo       : false,
                    conflictDetail: '',
                    hasConflict   : false,
                    historyDepth  : 0,
                    pendingCount  : 0,
                    replayedOps   : 0,
                    syncState     : 'idle'
                })
            }

            await me.hydrateOrSeedOrders()
        } catch (error) {
            if (outboxWasActive && me.outbox && !me.outbox.isDestroyed) {
                me.outbox.resume()
            }

            if (!me.isDestroyed && !me.component?.isDestroyed) {
                me.getStateProvider().setData({
                    lastReceipt: `Reset Local DB failed: ${error?.message || String(error)}`
                })
            }
        }
    }

    /**
     * @summary Synchronizes total count when the shared store finishes loading.
     */
    onStoreLoad() {
        let me    = this,
            store = me.getStore('orders');

        if (!store || me.isDestroyed || me.component?.isDestroyed) {
            return
        }

        me.getStateProvider().setData({totalOrders: store.count});
        me.syncHistoryState()
    }

    /**
     * @summary Redraws this window's Grid whenever the shared `OrderStore` pending-edit set changes.
     */
    onStorePendingChange() {
        let me = this;

        if (!me.isDestroyed && !me.component?.isDestroyed) {
            me.getReference('grid')?.view?.createViewData?.(false, true)
        }
    }

    /**
     * @summary Updates the live edit receipt whenever a row's quantity changes from either window.
     * @param {Object}   data
     * @param {Object[]} data.fields
     * @param {Object}   data.record
     */
    onStoreRecordChange({fields, record}) {
        let me = this;

        if (me.isDestroyed || me.component?.isDestroyed) {
            return
        }

        let store = me.getStore('orders');

        if (store?.writeOrigin === 'sync' || store?.writeOrigin === 'hydrate') {
            return
        }

        let qtyChange     = fields?.find(field => field.name === 'quantity'),
            formattedLine = currencyFormatter.format(record.lineTotal),
            qtyText       = qtyChange ? `${qtyChange.oldValue} → ${record.quantity}` : `${record.quantity}`;

        if (record?.orderId) {
            store?.markOrderPending?.(record.orderId)
        }

        me.syncHistoryState();
        me.getStateProvider().setData({
            lastReceipt: `${record.orderId} · Quantity ${qtyText} · Line total ${formattedLine} · Persisted to offline journal.`
        })
    }

    /**
     * @summary Triggers an immediate Outbox drain against the configured reconciliation server URL.
     * @returns {Promise<void>}
     */
    async onSyncNowClick() {
        let owner = this.getOwnerController();

        if (!owner) {
            return
        }

        await owner.syncNow()
    }

    /**
     * @summary Stores the optional reconciliation server URL on the owner StateProvider.
     * @param {Object} data
     * @param {String} data.value
     */
    onSyncUrlChange({value}) {
        let owner = this.getOwnerController();

        owner?.getStateProvider().setData({syncUrl: (value || '').trim()})
    }

    /**
     * @summary Toggles the active window between dark and light themes.
     * @param {Object} [data]
     * @returns {Promise<void>}
     */
    async onThemeButtonClick(data) {
        let me   = this,
            view = me.component?.up?.('viewport') || me.component;

        if (!view || view.isDestroyed) {
            return
        }

        await Neo.main?.DomAccess?.startViewTransition({
            delay   : 100,
            reveal  : {x: data?.clientX, y: data?.clientY},
            windowId: view.windowId
        }).catch(() => {});

        view.theme = view.getTheme() === 'neo-theme-neo-dark' ? 'neo-theme-neo-light' : 'neo-theme-neo-dark';
        me.syncThemeButton()
    }

    /**
     * @summary Undoes the latest committed edit on the shared `StoreHistory`.
     */
    onUndoClick() {
        let store  = this.getStore('orders'),
            result = store?.history?.undo();

        if (result?.status === 'committed') {
            let owner = this.getOwnerController();

            owner?.syncHistoryState();
            owner?.getStateProvider().setData({
                lastReceipt: 'Undid last edit on the shared OrderStore.'
            })
        }
    }

    /**
     * @summary Polls one snapshot from `Neo.main.addon.FrameTelemetry` and updates the telemetry bar.
     * @returns {Promise<void>}
     * @protected
     */
    async pollTelemetry() {
        let me    = this,
            addon = Neo.main?.addon?.FrameTelemetry;

        if (!addon || me.isDestroyed || me.component?.isDestroyed) {
            return
        }

        try {
            let snapshot  = await addon.getSnapshot({windowId: me.windowId}),
                formatted = me.formatTelemetrySnapshot(snapshot);

            if (!me.isDestroyed && !me.component?.isDestroyed) {
                if (me.isBorrower()) {
                    me.getStateProvider().setDataAtSameLevel(formatted)
                } else {
                    me.getStateProvider().setData(formatted)
                }
            }
        } catch {}
    }

    /**
     * @summary Synchronizes `store.pendingOrderIds` from `OfflineJournal#getPendingEntries()` and refreshes rendered rows.
     * @returns {Promise<void>}
     * @protected
     */
    async refreshPendingOrderIds() {
        let me      = this,
            store   = me.getStore('orders'),
            journal = store?.offlineJournal;

        if (!store || !store.pendingOrderIds || !journal || journal.isDestroyed) {
            return
        }

        try {
            let entries = await journal.getPendingEntries(),
                nextIds = new Set();

            if (me.isDestroyed || store.isDestroyed) {
                return
            }

            for (const entry of entries) {
                if (Array.isArray(entry?.records)) {
                    for (const rec of entry.records) {
                        if (rec?.key !== undefined && rec?.key !== null) {
                            nextIds.add(String(rec.key))
                        }
                    }
                }
            }

            store.setPendingOrderIds?.(nextIds)
        } catch {}
    }

    /**
     * @summary Restores persisted `'conflict'` status and server baseline details from durable Outbox plans when a
     * head-of-line entry remains blocked under `'reject-conflict'` (e.g. after a repeated Sync Now click or restart).
     * @returns {Promise<Boolean>}
     * @protected
     */
    async restorePersistedConflictState() {
        let me      = this,
            outbox  = me.outbox,
            journal = me.getStore('orders')?.offlineJournal;

        if (!outbox || outbox.isDestroyed || !journal || journal.isDestroyed) {
            return false
        }

        try {
            let entries = await journal.getPendingEntries();

            for (const entry of entries) {
                let plan = await outbox.loadDispatchPlan(entry.opId);

                if (!plan?.records) {
                    continue
                }

                let conflicted = plan.records.find(item => item?.state === 'conflict');

                if (conflicted) {
                    let serverRecord = conflicted.lastError?.serverRecord || null,
                        keyLabel     = String(conflicted.key ?? 'record'),
                        detail       = serverRecord?.quantity !== undefined
                            ? ` (server quantity: ${serverRecord.quantity})`
                            : '',
                        policy       = outbox.getConflictPolicyName?.() || 'reject-conflict';

                    if (!me.isDestroyed && !me.component?.isDestroyed) {
                        me.getStateProvider().setData({
                            conflictDetail: `${keyLabel}${detail}`,
                            hasConflict   : true,
                            lastReceipt   : `Conflict on ${keyLabel} under '${policy}'${detail}. Switch policy or resolve on the server, then click Sync Now.`
                        })
                    }

                    return true
                }
            }
        } catch {}

        return false
    }

    /**
     * @summary Starts main-thread `FrameTelemetry` sampling and periodic snapshot polling for this window.
     * @protected
     */
    startTelemetryPolling() {
        let me    = this,
            addon = Neo.main?.addon?.FrameTelemetry;

        if (!addon || me.#telemetryTimer) {
            return
        }

        addon.start({reset: true, windowId: me.windowId})
            .then(snapshot => {
                if (!me.isDestroyed && !me.component?.isDestroyed) {
                    let formatted = me.formatTelemetrySnapshot(snapshot);

                    if (me.isBorrower()) {
                        me.getStateProvider().setDataAtSameLevel(formatted)
                    } else {
                        me.getStateProvider().setData(formatted)
                    }
                }
            })
            .catch(() => {});

        me.#telemetryTimer = setInterval(() => {
            me.pollTelemetry()
        }, me.constructor.telemetryPollMs)
    }

    /**
     * @summary Stops periodic `FrameTelemetry` polling and halts the main-thread RAF/LongTask observer for this window.
     * @protected
     */
    stopTelemetryPolling() {
        let me = this;

        if (me.#telemetryTimer) {
            clearInterval(me.#telemetryTimer);
            me.#telemetryTimer = null
        }

        Neo.main?.addon?.FrameTelemetry?.stop({windowId: me.windowId}).catch(() => {})
    }

    /**
     * @summary Mirrors `StoreHistory` Undo/Redo readiness and depth onto the owner StateProvider.
     * @protected
     */
    syncHistoryState() {
        let me = this;

        if (me.isDestroyed || me.component?.isDestroyed) {
            return
        }

        let history      = me.getStore('orders')?.history,
            historyDepth = history
                ? (typeof history.serializeState === 'function'
                    ? (history.serializeState()?.rows?.length ?? 0)
                    : Math.max(0, (history.cursor ?? -1) + 1))
                : 0;

        me.getStateProvider().setData({
            canRedo: Boolean(history?.canRedo),
            canUndo: Boolean(history?.canUndo),
            historyDepth
        })
    }

    /**
     * @summary Drains queued offline journal mutations through `Outbox` when a reconciliation URL is configured.
     * @returns {Promise<Object|null>}
     */
    async syncNow() {
        let me            = this,
            stateProvider = me.getStateProvider(),
            syncUrl       = (stateProvider.getData('syncUrl') || '').trim();

        if (!syncUrl) {
            stateProvider.setData({
                lastReceipt: 'Local-only mode: enter a reconciliation endpoint URL (or pass ?syncUrl=...) to drain pending edits.'
            });
            return null
        }

        if (!me.outbox || me.outbox.isDestroyed) {
            return null
        }

        me.configureOutboxPipeline(syncUrl);

        let result = await me.outbox.flush();

        if (!me.isDestroyed && !me.component?.isDestroyed) {
            if (result?.syncState === 'idle' && result?.pendingCount === 0) {
                stateProvider.setData({
                    conflictDetail: '',
                    hasConflict   : false
                })
            } else if (result?.syncState === 'error' && !stateProvider.getData('hasConflict')) {
                await me.restorePersistedConflictState()
            }
        }

        return result
    }

    /**
     * @summary Updates the theme button label and icon to reflect the active window's theme.
     */
    syncThemeButton() {
        let me     = this,
            view   = me.component?.up?.('viewport') || me.component,
            dark   = view?.getTheme?.() === 'neo-theme-neo-dark',
            button = me.getReference('themeButton');

        button?.set({
            iconCls: dark ? 'fa-solid fa-sun' : 'fa-solid fa-moon',
            text   : dark ? 'Light theme' : 'Dark theme'
        })
    }
}

export default Neo.setupClass(MainContainerController);
