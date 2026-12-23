import Plugin from './Base.mjs';

/**
 * @summary Moves the items of a container into a browser window of their own, and back when that window closes.
 *
 * Both windows share one App Worker, so the items stay the same instances and keep their state. This takes
 * `useSharedWorkers`. The other window opens where the container stands on the screen. It shows a child app whose main view
 * is an empty container, and it follows the theme of the owner.
 *
 * ```javascript
 * plugins: [{module: Popout, url: './childapps/preview/index.html'}]
 *
 * // In a click handler
 * container.getPlugin('popout').open();
 * ```
 * @class Neo.plugin.Popout
 * @extends Neo.plugin.Base
 * @see Neo.code.LivePreview
 */
class Popout extends Plugin {
    static config = {
        /**
         * @member {String} className='Neo.plugin.Popout'
         * @protected
         */
        className: 'Neo.plugin.Popout',
        /**
         * @member {String} ntype='plugin-popout'
         * @protected
         */
        ntype: 'plugin-popout',
        /**
         * The page of the child app, relative to the page of the owner.
         * @member {String|null} url=null
         */
        url: null
    }

    /**
     * The window which has opened the other one. Only its main thread can close it, and knows if it is still there.
     * @member {String|null} openerId=null
     * @protected
     */
    openerId = null
    /**
     * What {@link #open} answers, while the window is on its way.
     * @member {Promise<Boolean>|null} opening=null
     * @protected
     */
    opening = null
    /**
     * The main view of the other window, while it shows the items.
     * @member {Neo.container.Base|null} target=null
     */
    target = null

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        Neo.currentWorker.on({
            connect   : me.onWindowConnect,
            disconnect: me.onWindowDisconnect,
            scope     : me
        })
    }

    /**
     * @summary Closes the window, which brings the items back.
     * @returns {Promise<Boolean>} False when there was none.
     */
    async close() {
        let {id, openerId} = this;

        return openerId !== null && Neo.Main.windowClose({names: [id], windowId: openerId})
    }

    /**
     * @summary Takes the items along, wherever they are.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        Neo.currentWorker.un({
            connect   : me.onWindowConnect,
            disconnect: me.onWindowDisconnect,
            scope     : me
        });

        me.target?.removeAll();
        // The window which has opened it may be on its way out too
        me.close().catch(Neo.emptyFn);

        super.destroy(...args)
    }

    /**
     * @summary Hands all items of one container to another one.
     * @param {Neo.container.Base} from
     * @param {Neo.container.Base} to
     * @protected
     */
    moveItems(from, to) {
        while (from.items.length) {
            to.add(from.removeAt(0, false))
        }
    }

    /**
     * @summary Sends the items into the window which this plugin has opened.
     * @param {Object} data
     * @param {String} data.windowId
     * @protected
     */
    onWindowConnect({windowId}) {
        let me      = this,
            {owner} = me,
            home    = Neo.apps[owner.windowId]?.mainView,
            target  = Neo.apps[windowId]?.mainView;

        if (target && new URLSearchParams(Neo.windowConfigs[windowId]?.url?.search).get('id') === me.id) {
            target.theme = owner.getTheme();
            home && target.observeConfig(home, 'theme', () => {target.theme = owner.getTheme()});

            me.target = target;
            me.moveItems(owner, target);
            owner.fire('popout', {target})
        }
    }

    /**
     * @summary Brings the items back, before the app of the closed window destroys its views.
     * @param {Object} data
     * @param {String} data.windowId
     * @protected
     */
    onWindowDisconnect({windowId}) {
        let me              = this,
            {owner, target} = me;

        if (target?.windowId === windowId) {
            me.target = null;

            me.moveItems(target, owner);
            owner.fire('popin')
        }
    }

    /**
     * @summary Opens the window, or brings it to the front when it is open. Calls which come while it opens share it.
     *
     * Call it right after a click, since browsers block a window which opens on its own.
     * @returns {Promise<Boolean>} False when the browser refused.
     */
    open() {
        let me = this;

        return me.opening ??= me.openWindow().finally(() => {me.opening = null})
    }

    /**
     * @summary Opens the window where the owner stands on the screen, and in its size.
     * @returns {Promise<Boolean>}
     * @protected
     */
    async openWindow() {
        let me                                   = this,
            {id, openerId, owner, url, windowId} = me,
            isOpen, left, rect, screen, top;

        // A window which closed before it had joined this worker never said so
        if (openerId !== null && await me.trap(Neo.Main.windowFocus({windowId: openerId, windowName: id}))) {
            return true
        }

        [rect, screen] = await me.trap(Promise.all([owner.getDomRect(), Neo.Main.getWindowData({windowId})]));
        left           = rect.left + screen.screenLeft;
        top            = rect.top  + screen.screenTop + screen.outerHeight - screen.innerHeight;

        isOpen = await Neo.Main.windowOpen({
            url           : `${url}?id=${id}`,
            windowFeatures: `height=${rect.height},left=${left},top=${top},width=${rect.width}`,
            windowId,
            windowName    : id
        });

        if (isOpen && me.isDestroyed) {
            await Neo.Main.windowClose({names: [id], windowId});
            return false
        }

        if (isOpen) {
            me.openerId = windowId
        }

        return isOpen
    }
}

/**
 * Fires on the owner after its items came back.
 * @event popin
 */

/**
 * Fires on the owner after its items have moved into the other window.
 * @event popout
 * @param {Object}             data
 * @param {Neo.container.Base} data.target The main view of the other window, which holds the items now
 */

export default Neo.setupClass(Popout);
