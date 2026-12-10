import ComponentController from '../../../src/controller/Component.mjs';
import NeoArray            from '../../../src/util/Array.mjs';
import StateProvider       from '../../../src/state/Provider.mjs';

/**
 * @summary Coordinates shared state provider bindings and theme synchronization strictly across this example's windows.
 * @class Neo.examples.stateProvider.multiWindow.ViewportController
 * @extends Neo.controller.Component
 */
class MainContainerController extends ComponentController {
    /**
     * Companion app name handled alongside the primary window.
     * @member {String} companionAppName='Neo.examples.stateProvider.multiWindow2'
     * @protected
     * @static
     */
    static companionAppName = 'Neo.examples.stateProvider.multiWindow2'
    /**
     * Primary app name owned by this controller.
     * @member {String} primaryAppName='Neo.examples.stateProvider.multiWindow'
     * @protected
     * @static
     */
    static primaryAppName = 'Neo.examples.stateProvider.multiWindow'

    /**
     * @member {String[]} connectedApps=[]
     */
    connectedApps = []
    /**
     * @member {Neo.state.Provider|null} mainStateProvider=null
     */
    mainStateProvider = null
    /**
     * Per-window `observeConfig` theme-subscription cleanups keyed by `windowId`.
     * @member {Map} themeCleanups
     */
    themeCleanups = new Map()
    /**
     * Owned example viewports keyed by `windowId`.
     * @member {Map} windowViews
     */
    windowViews = new Map()

    static config = {
        /**
         * @member {String} className='Neo.examples.stateProvider.multiWindow.ViewportController'
         * @protected
         */
        className: 'Neo.examples.stateProvider.multiWindow.ViewportController'
    }

    /**
     * @summary Subscribes to SharedWorker window connect and disconnect events.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        Neo.currentWorker.on({
            connect   : me.onAppConnect,
            disconnect: me.onAppDisconnect,
            scope     : me
        })
    }

    /**
     * @summary Releases SharedWorker listeners and per-window theme observers.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        for (let cleanup of me.themeCleanups.values()) {
            cleanup?.()
        }

        me.themeCleanups.clear();
        me.windowViews.clear();

        Neo.currentWorker.un({
            connect   : me.onAppConnect,
            disconnect: me.onAppDisconnect,
            scope     : me
        });

        super.destroy(...args)
    }

    /**
     * @summary Determines whether a connecting SharedWorker window belongs to this controller's window group.
     * @param {Object} data
     * @param {String} data.appName
     * @param {String|Number} data.windowId
     * @returns {Boolean}
     * @protected
     */
    isOwnedWindow(data) {
        let me                                 = this,
            {appName, windowId}                = data,
            ownerWindowId                      = me.windowId ?? me.component?.windowId,
            {companionAppName, primaryAppName} = me.constructor,
            companionView, requestedOwner;

        if (appName === primaryAppName) {
            return windowId === ownerWindowId
        }

        if (appName !== companionAppName) {
            return false
        }

        requestedOwner = new URLSearchParams(Neo.windowConfigs?.[windowId]?.url?.search).get('ownerWindowId');

        if (requestedOwner) {
            return requestedOwner === String(ownerWindowId)
        }

        companionView = Neo.apps[windowId]?.mainView;

        return Boolean(companionView && (!companionView.ownerWindowId || companionView.ownerWindowId === ownerWindowId))
    }

    /**
     * @summary Mounts the shared MainContainer and binds theme sync only across this example's own windows.
     * @param {Object} data
     * @param {String} data.appName
     * @param {String|Number} data.windowId
     */
    onAppConnect(data) {
        let me            = this,
            name          = data.appName,
            {windowId}    = data,
            ownerWindowId = me.windowId ?? me.component?.windowId,
            stateProvider, view;

        if (me.isDestroyed || !me.isOwnedWindow(data)) {
            return
        }

        if (name === me.constructor.companionAppName && Neo.apps[windowId]?.mainView) {
            Neo.apps[windowId].mainView.ownerWindowId = ownerWindowId
        }

        NeoArray.add(me.connectedApps, name);

        if (!me.mainStateProvider) {
            stateProvider = {
                data: {
                    user: {
                        firstname: 'Tobias',
                        lastname : 'Uhlig'
                    }
                }
            };
        } else {
            stateProvider = {
                parent: me.mainStateProvider
            };
        }

        import('../multiWindow/MainContainer.mjs').then(module => {
            if (me.isDestroyed) {
                return
            }

            let app          = Neo.apps[windowId],
                mainView     = app?.mainView,
                primaryTheme = mainView && mainView !== me.component ? me.component?.getTheme() : null;

            if (!mainView || mainView.isDestroyed) {
                return
            }

            me.themeCleanups.get(windowId)?.();
            me.windowViews.set(windowId, mainView);

            if (primaryTheme && mainView.theme !== primaryTheme) {
                mainView.theme = primaryTheme
            }

            me.themeCleanups.set(windowId, me.observeConfig(mainView, 'theme', theme => {
                if (!theme) {
                    return
                }

                for (let otherView of me.windowViews.values()) {
                    if (otherView && !otherView.isDestroyed && otherView !== mainView && otherView.theme !== theme) {
                        otherView.theme = theme
                    }
                }
            }));

            view = mainView.add({
                module: module.default,
                stateProvider
            });

            if (!me.mainStateProvider) {
                me.mainStateProvider = view.stateProvider
            }
        })
    }

    /**
     * @summary Cleans up tracked window references and theme subscriptions when an owned window disconnects.
     * @param {Object} data
     * @param {String} data.appName
     * @param {String|Number} data.windowId
     */
    onAppDisconnect(data) {
        let me         = this,
            name       = data.appName,
            {windowId} = data;

        if (!me.windowViews.has(windowId)) {
            return
        }

        me.themeCleanups.get(windowId)?.();
        me.themeCleanups.delete(windowId);
        me.windowViews.delete(windowId);
        NeoArray.remove(me.connectedApps, name)
    }
}

export default Neo.setupClass(MainContainerController);
