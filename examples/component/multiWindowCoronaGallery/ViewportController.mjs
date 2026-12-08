import Controller from '../coronaGallery/ViewportController.mjs';

/**
 * @summary Synchronizes the detached GalleryControls window lifecycle and theme with its owning gallery viewport.
 * @class Neo.examples.component.multiWindowCoronaGallery.ViewportController
 * @extends Neo.examples.component.coronaGallery.ViewportController
 */
class ViewportController extends Controller {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.multiWindowCoronaGallery.ViewportController'
         * @protected
         */
        className: 'Neo.examples.component.multiWindowCoronaGallery.ViewportController'
    }

    /**
     * @member {String[]} connectedApps=[]
     */
    connectedApps = []
    /**
     * @member {Neo.container.Viewport|null} controlsView=null
     */
    controlsView = null
    /**
     * @member {String|Number|null} controlsWindowId=null
     */
    controlsWindowId = null
    /**
     * @member {Function|null} releaseControlsTheme=null
     */
    releaseControlsTheme = null

    /**
     * @summary Opens a detached GalleryControls popup bound to this gallery window's `windowId`.
     */
    async createPopupWindow() {
        let me                         = this,
            {windowId}                 = me,
            {config, windowConfigs}    = Neo,
            {environment}              = config,
            {basePath}                 = windowConfigs[windowId] || windowConfigs[Object.keys(windowConfigs)[0]],
            widget                     = me.getReference('controls-panel'),
            winData                    = await Neo.Main.getWindowData({windowId}),
            rect                       = await me.component.getDomRect(widget.id),
            {height, left, top, width} = rect,
            windowName                 = `GalleryControls_${windowId}`;

        if (environment !== 'development') {
            basePath = `${basePath + environment}/`
        }

        height += 1; // popup header in Chrome => height + 1, top -63
        left   += (width + winData.screenLeft);
        top    += (winData.outerHeight - winData.innerHeight + winData.screenTop - 63);

        // Mounted inside a code.LivePreview, the popup header should be within the content (height-wise)
        // See: https://github.com/neomjs/neo/issues/5991
        if (me.component.up('live-preview')) {
            height -= 63;
            top    += 63;
        }

        if (!me.connectedApps.includes(windowName)) {
            me.connectedApps.push(windowName)
        }

        await Neo.Main.windowOpen({
            url           : `${basePath}examples/component/multiWindowCoronaGallery/childapp/?ownerWindowId=${encodeURIComponent(windowId)}`,
            windowFeatures: `height=${height},left=${left},top=${top},width=${width}`,
            windowId,
            windowName
        })
    }

    /**
     * @summary Releases worker connect/disconnect listeners and detached-controls theme observation.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.releaseControlsTheme?.();
        me.set({
            controlsView        : null,
            controlsWindowId    : null,
            releaseControlsTheme: null
        });

        Neo.currentWorker.un({
            connect   : me.onAppConnect,
            disconnect: me.onAppDisconnect,
            scope     : me
        });

        super.destroy(...args)
    }

    /**
     * @summary Determines whether a connecting GalleryControls window belongs to this controller.
     * @param {Object} data
     * @param {String} data.appName
     * @param {String|Number} data.windowId
     * @returns {Boolean}
     * @protected
     */
    isOwnedPopup(data) {
        let me            = this,
            {windowId}    = data,
            mainView      = Neo.apps[windowId]?.mainView,
            ownerWindowId = new URLSearchParams(Neo.windowConfigs?.[windowId]?.url?.search).get('ownerWindowId');

        if (data.appName !== 'GalleryControls' || !mainView || me.isDestroyed || me.component?.isDestroyed) {
            return false
        }

        if (ownerWindowId) {
            return ownerWindowId === String(me.windowId)
        }

        return !me.controlsView && (!mainView.ownerWindowId || mainView.ownerWindowId === me.windowId)
    }

    /**
     * @summary Attaches the controls panel to the GalleryControls popup owned by this window and syncs theme only with it.
     * @param {Object} data
     * @param {String} data.appName
     * @param {String|Number} data.windowId
     */
    async onAppConnect(data) {
        let me = this;

        if (me.isOwnedPopup(data)) {
            let activeTheme = me.component.getTheme(),
                {mainView}  = Neo.apps[data.windowId];

            mainView.ownerWindowId = me.windowId;
            me.releaseControlsTheme?.();
            me.controlsView     = mainView;
            me.controlsWindowId = data.windowId;

            if (activeTheme && mainView.theme !== activeTheme) {
                mainView.theme = activeTheme
            }

            me.releaseControlsTheme = me.observeConfig(mainView, 'theme', theme => {
                if (theme && !me.component.isDestroyed && me.component.theme !== theme) {
                    me.component.theme = theme
                }
            });

            me.getReference('maximise-button').hidden = true;

            mainView.add(me.getReference('controls-panel'))
        }
    }

    /**
     * @summary Re-attaches the controls panel and clears detached-controls theme bindings when this controller's popup closes.
     * @param {Object} data
     * @param {String} data.appName
     * @param {String|Number} data.windowId
     */
    async onAppDisconnect(data) {
        let me                  = this,
            {appName, windowId} = data;

        if (appName === 'GalleryControls' && windowId === me.controlsWindowId) {
            me.releaseControlsTheme?.();
            me.set({
                controlsView        : null,
                controlsWindowId    : null,
                releaseControlsTheme: null
            });
            me.component.add(me.getReference('controls-panel'));
            me.getReference('maximise-button').hidden = false
        }
        // Close popup windows when closing or reloading the main window
        else if (appName === 'Neo.examples.component.multiWindowCoronaGallery' && windowId === me.windowId) {
            Neo.Main.windowClose({names: me.connectedApps, windowId})
        }
    }

    /**
     * @summary Subscribes to SharedWorker window events and forwards main-viewport theme writes only to the active popup.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        Neo.currentWorker.on({
            connect   : me.onAppConnect,
            disconnect: me.onAppDisconnect,
            scope     : me
        });

        me.observeConfig(me.component, 'theme', theme => {
            let {controlsView} = me;

            if (theme && controlsView && !controlsView.isDestroyed && controlsView.theme !== theme) {
                controlsView.theme = theme
            }
        })
    }

    /**
     * @param {Object} data
     */
    async onMaximiseButtonClick(data) {
        await this.createPopupWindow()
    }
}

export default Neo.setupClass(ViewportController);
