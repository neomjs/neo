import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import Container                 from '../../../src/container/Base.mjs';
import DeskView                  from './DeskView.mjs';
import MainContainerController   from './MainContainerController.mjs';

/**
 * @summary Linked Borrower container sharing Window 1's single-owner `StateProvider` and `OrderStore`.
 *
 * Never declares its own `stores.orders`, `StoreHistory`, `OfflineJournal`, or `Outbox`. Validates Window 1
 * through `Neo.bootingWindowId` and `nativeRoute` (`examples/list/onAir/app.mjs` pattern), attaches strictly
 * via `stateProvider: {parent: desk.getStateProvider()}`, preserves Window 1 on borrower close, and transitions
 * cleanly to a disconnected state if the Owner window departs.
 *
 * @class Neo.examples.grid.localFirstDesk.BorrowerContainer
 * @extends Neo.container.Base
 */
class BorrowerContainer extends Container {
    /**
     * State applied at the Borrower's own StateProvider level when no live Owner window is attached.
     * @member {Object} disconnectedData
     * @static
     */
    static disconnectedData = Object.freeze({
        canRedo        : false,
        canUndo        : false,
        conflictPolicy : 'reject-conflict',
        hasConflict    : false,
        isBorrower     : true,
        isDisconnected : true,
        lastReceipt    : 'Owner window disconnected. Open a second window from an active Local-First Order Desk to reconnect.',
        longTaskSummary: 'Unavailable',
        pendingCount   : 0,
        rafSummary     : 'Unavailable',
        syncState      : 'idle',
        syncUrl        : ''
    })
    /**
     * Expected application name of the Owner window hosting the sole `stores.orders` provider.
     * @member {String} ownerAppName='Neo.examples.grid.localFirstDesk'
     * @static
     */
    static ownerAppName = 'Neo.examples.grid.localFirstDesk'

    static config = {
        /**
         * @member {String} className='Neo.examples.grid.localFirstDesk.BorrowerContainer'
         * @protected
         */
        className: 'Neo.examples.grid.localFirstDesk.BorrowerContainer',
        /**
         * Reuses the Owner viewport's stylesheet inside the linked popup window.
         * @member {String[]} additionalThemeFiles=['Neo.examples.grid.localFirstDesk.MainContainer']
         */
        additionalThemeFiles: ['Neo.examples.grid.localFirstDesk.MainContainer'],
        /**
         * @member {Neo.controller.Component} controller=MainContainerController
         */
        controller: MainContainerController,
        /**
         * Optional config overrides merged into the child {@link DeskView} via `[mergeFrom]`.
         * @member {Object|null} deskConfig_=null
         * @reactive
         */
        deskConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Marks this container as a linked borrower so the controller never re-initializes the Store or Outbox.
         * @member {Boolean} isBorrower=true
         */
        isBorrower: true,
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                desk: {
                    [mergeFrom]: 'deskConfig',
                    isBorrower : true,
                    module     : DeskView,
                    reference  : 'desk'
                }
            }
        },
        /**
         * @member {String} layout='fit'
         */
        layout: 'fit',
        /**
         * Window identifier of the Owner window providing the parent `StateProvider`, or `null` when detached.
         * @member {String|null} ownerWindowId=null
         */
        ownerWindowId: null
    }

    /**
     * @summary Opens a linked second window owned by `ownerView` inside the same SharedWorker.
     * @param {Neo.examples.grid.localFirstDesk.MainContainer} ownerView Active Owner viewport
     * @returns {Promise<Boolean>} True when the browser admitted the popup window
     * @static
     */
    static async openWindow(ownerView) {
        let {windowId} = ownerView;

        if (!Neo.currentWorker?.isSharedWorker) {
            return false
        }

        let url = new URL(Neo.windowConfigs[windowId].url.href);

        url.searchParams.set('borrower', '1');

        try {
            return await Neo.Main.windowOpen({
                url           : url.href,
                windowFeatures: 'popup=yes,width=1440,height=800',
                windowId,
                windowName    : `local-first-desk-borrower-${windowId}`
            })
        } catch {
            return false
        }
    }

    /**
     * @summary Validates `nativeRoute` and live SharedWorker window state to locate the Owner desk for a Borrower.
     * @param {Object}        params
     * @param {Object}        [params.apps=Neo.apps]
     * @param {Object|null}   params.data             Result of `Neo.Main.getWindowData({windowId})`
     * @param {Function}      [params.isWindowDeparted] Departure predicate defaulting to `Neo.currentWorker.isWindowDeparted`
     * @param {String}        params.windowId         Booting borrower window identifier
     * @returns {{desk: Neo.container.Viewport, ownerWindowId: String}|null}
     * @static
     */
    static resolveOwnerDesk({apps=Neo.apps, data, isWindowDeparted, windowId}={}) {
        let route    = data?.nativeRoute,
            owner    = route?.targetWindowId === windowId ? apps?.[route.ownerWindowId] : null,
            departed = typeof isWindowDeparted === 'function'
                ? isWindowDeparted
                : (id => Boolean(Neo.currentWorker?.isWindowDeparted?.(id)));

        if (owner?.name === this.ownerAppName && !departed(owner.windowId) && owner.mainView && !owner.mainView.isDestroyed) {
            return {
                desk         : owner.mainView,
                ownerWindowId: owner.windowId
            }
        }

        return null
    }

    /**
     * @summary Subscribes to SharedWorker window departure events when linked to an Owner window.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        if (me.ownerWindowId && Neo.currentWorker?.on) {
            Neo.currentWorker.on({
                disconnect: me.onOwnerDisconnect,
                scope     : me
            })
        }
    }

    /**
     * @summary Detaches the SharedWorker departure listener while preserving the Owner window's StateProvider and Store.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        if (me.ownerWindowId && Neo.currentWorker?.un) {
            Neo.currentWorker.un({
                disconnect: me.onOwnerDisconnect,
                scope     : me
            })
        }

        if (me.stateProvider && !me.stateProvider.isDestroyed) {
            me.stateProvider.parent = null
        }

        super.destroy(...args)
    }

    /**
     * @summary Transitions this Borrower cleanly to its disconnected cue before the departing Owner tears down its provider.
     * @param {Object} data
     * @param {String} data.windowId Departing browser window identifier
     */
    onOwnerDisconnect({windowId}) {
        let me = this;

        if (windowId !== me.ownerWindowId || me.isDestroyed) {
            return
        }

        if (me.stateProvider && !me.stateProvider.isDestroyed) {
            me.stateProvider.setDataAtSameLevel({...BorrowerContainer.disconnectedData});
            me.stateProvider.parent = null
        }
    }
}

export default Neo.setupClass(BorrowerContainer);
