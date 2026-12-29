import {isDescriptor} from '../../../src/core/ConfigSymbols.mjs';
import IndexedDB      from '../../../src/data/connection/IndexedDB.mjs';
import OfflineJournal from '../../../src/data/OfflineJournal.mjs';
import OrderData      from './OrderData.mjs';
import OrderModel     from './OrderModel.mjs';
import Pipeline       from '../../../src/data/Pipeline.mjs';
import Store          from '../../../src/data/Store.mjs';
import StoreHistory   from '../../../src/data/StoreHistory.mjs';

/**
 * @summary Local-first Turbo Mode order store (`autoInitRecords: false`) backed by a Data-worker IndexedDB
 * read/write pipeline, `Neo.data.StoreHistory` Undo/Redo, and `Neo.data.OfflineJournal` durability.
 *
 * Instantiated once inside Window 1's {@link Neo.examples.grid.localFirstDesk.MainContainerStateProvider};
 * borrower windows inherit this exact instance via `{parent: owner.getStateProvider()}` without creating a
 * second store, history, or journal.
 *
 * @class Neo.examples.grid.localFirstDesk.OrderStore
 * @extends Neo.data.Store
 */
class OrderStore extends Store {
    static config = {
        /**
         * @member {String} className='Neo.examples.grid.localFirstDesk.OrderStore'
         * @protected
         */
        className: 'Neo.examples.grid.localFirstDesk.OrderStore',
        /**
         * Keeps 50,000–100,000 unedited rows as lightweight raw objects and hydrates edited/visible rows lazily.
         * @member {Boolean} autoInitRecords=false
         */
        autoInitRecords: false,
        /**
         * Enables `Neo.data.StoreHistory` for reactive Undo/Redo recovery across offline edits and cold restarts.
         * @member {Object} history={module:StoreHistory}
         * @reactive
         */
        history: {
            [isDescriptor]: true,
            clone         : 'deep',
            value         : {
                module: StoreHistory
            }
        },
        /**
         * @member {String} keyProperty='orderId'
         */
        keyProperty: 'orderId',
        /**
         * @member {Neo.data.Model} model=OrderModel
         */
        model: OrderModel,
        /**
         * Multi-store IndexedDB offline journal persisting ordered mutations, history snapshots, and saved rows.
         * @member {Object} offlineJournal
         * @reactive
         */
        offlineJournal: {
            [isDescriptor]: true,
            clone         : 'deep',
            value         : {
                connection: {
                    dbName      : OrderData.DB_NAME,
                    keyPath     : 'orderId',
                    module      : IndexedDB,
                    objectStores: OrderData.getObjectStores(),
                    storeName   : OrderData.RECORDS_STORE,
                    version     : OrderData.DB_VERSION
                },
                journalStoreName: OrderData.JOURNAL_STORE,
                metaStoreName   : OrderData.META_STORE,
                module          : OfflineJournal,
                recordsStoreName: OrderData.RECORDS_STORE
            }
        },
        /**
         * Data-worker IndexedDB pipeline offloading bulk seed writes and cold-restart reads off the App Worker.
         * @member {Object} pipeline
         * @reactive
         */
        pipeline: {
            [isDescriptor]: true,
            clone         : 'deep',
            value         : {
                connection: {
                    className   : 'Neo.data.connection.IndexedDB',
                    dbName      : OrderData.DB_NAME,
                    keyPath     : 'orderId',
                    objectStores: OrderData.getObjectStores(),
                    storeName   : OrderData.RECORDS_STORE,
                    version     : OrderData.DB_VERSION
                },
                module         : Pipeline,
                workerExecution: 'data'
            }
        }
    }

    /**
     * Order keys that currently have un-synced local edits persisted in {@link #offlineJournal}.
     * Shared across Owner and Borrower windows so pending edits render a live indicator in every Grid view.
     * @member {Set<String>} pendingOrderIds=new Set()
     */
    pendingOrderIds = new Set()

    /**
     * @summary Marks a single order key as locally pending and notifies every mounted window subscribed to this store.
     * @param {String} orderId
     * @returns {Boolean} True when the key was newly added
     */
    markOrderPending(orderId) {
        let me = this;

        if (!orderId) {
            return false
        }

        let key = String(orderId);

        if (me.pendingOrderIds.has(key)) {
            return false
        }

        me.pendingOrderIds.add(key);
        me.fire('pendingChange', {pendingOrderIds: me.pendingOrderIds});
        return true
    }

    /**
     * @summary Replaces the shared pending order key set and notifies every mounted window when membership changes.
     * @param {Iterable<String>} nextIds
     * @returns {Boolean} True when membership changed
     */
    setPendingOrderIds(nextIds) {
        let me      = this,
            next    = new Set(nextIds),
            prev    = me.pendingOrderIds,
            changed = prev.size !== next.size || [...next].some(id => !prev.has(id));

        if (!changed) {
            return false
        }

        me.pendingOrderIds = next;
        me.fire('pendingChange', {pendingOrderIds: me.pendingOrderIds});
        return true
    }
}

export default Neo.setupClass(OrderStore);
