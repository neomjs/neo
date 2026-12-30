import OrderStore    from './OrderStore.mjs';
import StateProvider from '../../../src/state/Provider.mjs';

/**
 * @summary Sole owner `Neo.state.Provider` for `examples/grid/localFirstDesk`.
 *
 * Instantiates the single shared `stores.orders` {@link Neo.examples.grid.localFirstDesk.OrderStore} and
 * holds reactive Undo/Redo, Outbox sync, conflict, and hydration telemetry state. Linked borrower windows
 * attach via `{parent: owner.getStateProvider()}` and NEVER declare their own `stores.orders`.
 *
 * @class Neo.examples.grid.localFirstDesk.MainContainerStateProvider
 * @extends Neo.state.Provider
 */
class MainContainerStateProvider extends StateProvider {
    static config = {
        /**
         * @member {String} className='Neo.examples.grid.localFirstDesk.MainContainerStateProvider'
         * @protected
         */
        className: 'Neo.examples.grid.localFirstDesk.MainContainerStateProvider',
        /**
         * @member {Object} data
         * @reactive
         */
        data: {
            canRedo          : false,
            canUndo          : false,
            conflictDetail   : '',
            conflictPolicy   : 'reject-conflict',
            hasConflict      : false,
            historyDepth     : 0,
            hydrateDurationMs: null,
            isBorrower       : false,
            isDisconnected   : false,
            lastReceipt      : 'Hydrating local IndexedDB orders…',
            longTaskSummary  : 'Checking…',
            pendingCount     : 0,
            rafSummary       : 'Measuring…',
            replayDurationMs : null,
            replayedOps      : 0,
            syncState        : 'idle',
            syncUrl          : '',
            timeToUsableMs   : null,
            totalOrders      : 0
        },
        /**
         * @member {Object} stores
         * @reactive
         */
        stores: {
            orders: {
                module: OrderStore
            }
        }
    }
}

export default Neo.setupClass(MainContainerStateProvider);
