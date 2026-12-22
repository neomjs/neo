import Plugin from './Base.mjs';

/**
 * @summary Moves the items of a container into a browser window of their own, and back when that window closes.
 *
 * Both windows share one App Worker, so the items stay the same instances and keep their state. This takes
 * `useSharedWorkers`. The other window opens where the container stands on the screen. It shows a child app whose main view
 * is an empty container, and it follows the theme of the owner.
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
     * True from the moment the browser has opened the window until it is gone.
     * @member {Boolean} isOpen=false
     */
    isOpen = false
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
     * @returns {Promise<Boolean>}
     */
    async close() {
        return Neo.Main.windowClose({names: [this.id], windowId: this.owner.windowId})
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

        if (me.isOpen) {
            me.target?.removeAll();
            // The window of the owner may be on its way out too
            me.close().catch(Neo.emptyFn)
        }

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
            me.isOpen = false;
            me.target = null;

            me.moveItems(target, owner);
            owner.fire('popin')
        }
    }

    /**
     * @summary Opens the window. Call it right after a click, since browsers block a window which opens on its own.
     * @returns {Promise<Boolean>} False when the browser refused.
     */
    async open() {
        let me                    = this,
            {id, owner, windowId} = me,
            [rect, screen]        = await Promise.all([owner.getDomRect(), Neo.Main.getWindowData({windowId})]),
            top                   = rect.top  + screen.screenTop + screen.outerHeight - screen.innerHeight,
            left                  = rect.left + screen.screenLeft;

        me.isOpen = await Neo.Main.windowOpen({
            url           : `${me.url}?id=${id}`,
            windowFeatures: `height=${rect.height},left=${left},top=${top},width=${rect.width}`,
            windowId,
            windowName    : id
        });

        return me.isOpen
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
