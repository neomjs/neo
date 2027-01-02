import Plugin         from './Base.mjs';
import {generateUUID} from '../util/UUID.mjs';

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
         * True closes the popped-out window from its own main thread when the owner's window disconnects.
         * Set to `false` when the owner shows its own end screen inside the popped-out window on teardown.
         * @member {Boolean} closeOnOpenerDisconnect=true
         */
        closeOnOpenerDisconnect: true,
        /**
         * Plain-text notice shown inside the popped-out window if the browser refuses to close it after the opener disconnects.
         * @member {String} openerClosedNotice='Main window closed or reloaded.'
         */
        openerClosedNotice: 'Main window closed or reloaded.',
        /**
         * The page of the child app, relative to the page of the owner.
         * @member {String|null} url=null
         */
        url: null
    }

    /**
     * Per-open token minted by {@link #openWindow} so a delayed child window from a prior page cannot claim a fresh plugin.
     * @member {String|null} openToken=null
     * @protected
     */
    openToken = null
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
        let {id, openerId, owner, target} = this;

        if (openerId !== null) {
            return Neo.Main.windowClose({names: [id], windowId: openerId})
        }

        return Boolean(
            target && !target.isDestroyed && !Neo.currentWorker.isWindowDeparted?.(owner?.windowId) &&
            await Neo.Main.windowCloseSelf?.({windowId: target.windowId})
        )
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
     * @param {Object} data          Connect event payload from the App worker
     * @param {String} data.windowId Connecting child window id
     * @protected
     */
    onWindowConnect(data) {
        let me         = this,
            {windowId} = data,
            {owner}    = me,
            home       = Neo.apps[owner.windowId]?.mainView,
            target     = Neo.apps[windowId]?.mainView,
            params     = new URLSearchParams(Neo.windowConfigs?.[windowId]?.url?.search),
            token      = params.get('popoutToken');

        if (target && params.get('id') === me.id && (token === null || token === me.openToken)) {
            data.claimed = true;
            target.theme = owner.getTheme();
            home && target.observeConfig(home, 'theme', () => {target.theme = owner.getTheme()});

            me.target = target;
            me.moveItems(owner, target);
            owner.fire('popout', {target})
        }
    }

    /**
     * @summary Brings the items back when the popped-out window closes, or closes it when the owner's window disconnects.
     * @param {Object} data          Disconnect event payload from the App worker
     * @param {String} data.windowId Disconnecting window id
     * @protected
     */
    onWindowDisconnect({windowId}) {
        let me                        = this,
            {openerId, owner, target} = me;

        if (target?.windowId === windowId) {
            me.target = null;

            me.moveItems(target, owner);
            owner.fire('popin');
            return
        }

        if (owner?.windowId === windowId) {
            me.openerId = me.openToken = null;

            if (target && !target.isDestroyed && me.closeOnOpenerDisconnect) {
                me.target = null;
                target.removeAll();
                Neo.currentWorker.closeOrphanedPopout(target.windowId, me.openerClosedNotice)
            }
            return
        }

        if (openerId === windowId) {
            me.openerId = null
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
        me.openToken   = generateUUID();

        isOpen = await Neo.Main.windowOpen({
            url           : `${url}?id=${id}&popoutToken=${me.openToken}`,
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
        } else {
            me.openToken = null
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
