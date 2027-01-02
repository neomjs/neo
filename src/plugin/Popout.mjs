import EmptyState from '../component/EmptyState.mjs';
import Plugin     from './Base.mjs';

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
     * True once the owner's window has disconnected, so teardown skips dead-opener close calls.
     * @member {Boolean} openerDisconnected=false
     * @protected
     */
    openerDisconnected = false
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
     * True while {@link Neo.Main#windowOpen} is in flight for this plugin.
     * @member {Boolean} openingWindow=false
     * @protected
     */
    openingWindow = false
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
        let {id, openerId, target} = this;

        if (openerId !== null) {
            return Neo.Main.windowClose({names: [id], windowId: openerId})
        }

        return Boolean(target && !target.isDestroyed && await Neo.Main.windowCloseSelf?.({windowId: target.windowId}))
    }

    /**
     * @summary Asks the popped-out window's own main thread to close itself, showing a plain-text notice if the browser refuses.
     * @param {Neo.container.Base} target The main view of the popped-out window
     * @param {String}             notice Plain-text message shown when the browser refuses to close the window
     * @returns {Promise<Boolean>} True when the window closed or disconnected; false when the browser refused
     * @protected
     */
    async closeTarget(target, notice) {
        let me       = this,
            windowId = target?.windowId,
            closed   = false;

        if (!windowId || target.isDestroyed) {
            return false
        }

        try {
            closed = Boolean(await Neo.Main.windowCloseSelf?.({windowId}))
        } catch (error) {
            if (me.isWindowDeparture(error, windowId) || target.isDestroyed) {
                return true
            }
        }

        if (!closed && !target.isDestroyed) {
            me.showOpenerClosedNotice(target, notice)
        }

        return closed
    }

    /**
     * @summary Takes the items along, wherever they are.
     * @param {...*} args
     */
    destroy(...args) {
        let me                                     = this,
            {openerDisconnected, openerId, target} = me,
            closeFallback                          = !openerDisconnected && me.closeOnOpenerDisconnect && target && !target.isDestroyed,
            notice                                 = me.openerClosedNotice;

        Neo.currentWorker.un({
            connect   : me.onWindowConnect,
            disconnect: me.onWindowDisconnect,
            scope     : me
        });

        target?.removeAll();

        if (!openerDisconnected) {
            // The window which has opened it may be on its way out too
            me.close().catch(error => {
                if (closeFallback && me.isWindowDeparture(error, openerId)) {
                    me.closeTarget(target, notice)
                }
            })
        }

        super.destroy(...args)
    }

    /**
     * @summary Reports whether a remote call rejection came from the targeted window disconnecting.
     * @param {*}      error    Rejection reason from a remote call
     * @param {String} windowId Targeted window id
     * @returns {Boolean}
     * @protected
     */
    isWindowDeparture(error, windowId) {
        return Boolean(
            Neo.currentWorker?.isDeparture?.(error, windowId) ||
            error?.code === 'NEO_DEAD_PORT' ||
            error?.name === 'PortDisconnectedError'
        )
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

        if (me.openerDisconnected) {
            return
        }

        if (target && new URLSearchParams(Neo.windowConfigs[windowId]?.url?.search).get('id') === me.id) {
            target.theme = owner.getTheme();
            home && target.observeConfig(home, 'theme', () => {target.theme = owner.getTheme()});

            me.target = target;
            me.moveItems(owner, target);
            owner.fire('popout', {target})
        }
    }

    /**
     * @summary Brings the items back when the popped-out window closes, or closes it when the owner's window disconnects.
     * @param {Object} data
     * @param {String} data.windowId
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

        if (openerId === windowId) {
            me.openerId = null
        }

        if (owner?.windowId === windowId) {
            me.openerDisconnected = true;

            if (me.closeOnOpenerDisconnect) {
                if (target && !target.isDestroyed) {
                    me.target = null;
                    me.closeTarget(target, me.openerClosedNotice);
                    target.removeAll()
                } else if (openerId === windowId || me.openingWindow) {
                    me.watchLateConnect()
                }
            }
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

        me.openingWindow = true;

        try {
            isOpen = await Neo.Main.windowOpen({
                url           : `${url}?id=${id}`,
                windowFeatures: `height=${rect.height},left=${left},top=${top},width=${rect.width}`,
                windowId,
                windowName    : id
            })
        } finally {
            if (!me.isDestroyed) {
                me.openingWindow = false
            }
        }

        if (isOpen && (me.isDestroyed || me.openerDisconnected)) {
            await Neo.Main.windowClose({names: [id], windowId}).catch(Neo.emptyFn);
            return false
        }

        if (isOpen) {
            me.openerId = windowId
        }

        return isOpen
    }

    /**
     * @summary Shows a plain-text notice inside a popped-out window that the browser refused to close.
     * @param {Neo.container.Base} target The main view of the popped-out window
     * @param {String}             notice Plain-text message to display
     * @protected
     */
    showOpenerClosedNotice(target, notice) {
        if (notice && target && !target.isDestroyed) {
            target.items.length && target.removeAll();
            target.add({
                module      : EmptyState,
                cls         : ['neo-popout-opener-closed'],
                contentAlign: 'center',
                role        : 'status',
                text        : notice,
                ui          : 'plain'
            })
        }
    }

    /**
     * @summary Closes a popup that finishes booting after its opener already disconnected.
     * @protected
     */
    watchLateConnect() {
        let me     = this,
            {id}   = me,
            notice = me.openerClosedNotice,
            worker = Neo.currentWorker,
            timer;

        let onConnect = ({windowId}) => {
            let target = Neo.apps[windowId]?.mainView;

            if (target && new URLSearchParams(Neo.windowConfigs[windowId]?.url?.search).get('id') === id) {
                clearTimeout(timer);
                worker.un({connect: onConnect});
                me.closeTarget(target, notice)
            }
        };

        timer = setTimeout(() => {
            worker.un({connect: onConnect})
        }, 30000);
        timer.unref?.();

        worker.on({connect: onConnect})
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
