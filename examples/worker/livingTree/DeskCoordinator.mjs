import DeskCoordinatorBase from '../DeskCoordinatorBase.mjs';
import TreeState           from './TreeState.mjs';

/**
 * @summary Knows where the windows lie on the desktop, and where in it the tree stands.
 *
 * It tells the canvas worker both, whenever a window comes, moves, changes its size or leaves. The tree gets a new place only when it
 * needs one: once a window comes or leaves, it stands in the middle of all of them. A window that only moves looks at another part of
 * it, like a hole in a sheet of paper that somebody pushes around.
 * @class Neo.examples.worker.livingTree.DeskCoordinator
 * @extends Neo.examples.worker.DeskCoordinatorBase
 * @singleton
 */
class DeskCoordinator extends DeskCoordinatorBase {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.livingTree.DeskCoordinator'
         * @protected
         */
        className: 'Neo.examples.worker.livingTree.DeskCoordinator',
        /**
         * @member {String} defaultRole='view'
         */
        defaultRole: 'view',
        /**
         * @member {Number} minWorldHeight=1
         */
        minWorldHeight: 1,
        /**
         * @member {Number} minWorldWidth=1
         */
        minWorldWidth: 1,
        /**
         * @member {String} popupNamePrefix='neo-living-tree'
         */
        popupNamePrefix: 'neo-living-tree',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true,
        /**
         * Nobody has to ask the tree how it is.
         * @member {Number} telemetryIntervalMs=0
         */
        telemetryIntervalMs: 0
    }

    /**
     * Where the tree stands on the desktop.
     * @member {{height: Number, width: Number, x: Number, y: Number}|null} frame=null
     * @protected
     */
    frame = null
    /**
     * Whether the canvas worker has the history.
     * @member {Boolean} isPlanted=false
     * @protected
     */
    isPlanted = false
    /**
     * Whether the tree is planted as soon as the history is there.
     * @member {Boolean} isWaiting=false
     * @protected
     */
    isWaiting = false
    /**
     * The most pixels the picture may have. Two large screens would need more memory than a graphics card likes to give, so a
     * picture that is larger gets fewer pixels than the screens have. Drawing only what the windows show would be the better way.
     * @member {Number} maxPixels=12e6
     */
    maxPixels = 12e6
    /**
     * The name of the scene behind all windows.
     * @member {String} sceneId='living-tree'
     */
    sceneId = 'living-tree'
    /**
     * The windows and their sizes when the tree got its place.
     * @member {String} seats=''
     * @protected
     */
    seats = ''

    /**
     * @summary Keeps the part of a window in which the tree may stand.
     * @param {Object} data
     * @returns {Object}
     * @protected
     */
    createWindowEntry(data) {
        return {...super.createWindowEntry(data), stage: data.stage}
    }

    /**
     * @param {String} theme
     * @returns {String} A new window starts with the theme of the one it comes from
     * @protected
     */
    formatThemeParam(theme) {
        return theme
    }

    /**
     * @returns {{height: Number, width: Number}}
     * @protected
     */
    getPopupSize() {
        return {height: 680, width: 520}
    }

    /**
     * @returns {{hasCanvas: Boolean, slot: Number}}
     */
    getRoleSpec() {
        return {hasCanvas: true, slot: 1}
    }

    /**
     * @summary The window has to be on the desk before its canvas arrives in the worker, so `registerWindow()` waits for that itself.
     * @protected
     */
    onWindowRegistered() {}

    /**
     * @summary Brings the history to the canvas worker, once for all windows, and lets the tree grow there.
     * @returns {Promise<void>}
     */
    async plant() {
        let me        = this,
            carrier   = me.getCarrierWindow(),
            {tickets} = TreeState.stores,
            scope;

        if (!tickets.isLoaded) {
            // Another window may join while the first one still waits
            me.isWaiting || tickets.on({load: me.plant, once: true, scope: me});
            me.isWaiting = true
        } else if (!me.isPlanted && carrier) {
            me.isPlanted = true;
            scope        = {canvasId: me.sceneId, windowId: carrier.windowId};

            await carrier.canvas.renderer.setScene({...tickets.columns, ...scope});
            TreeState.grow()
        }
    }

    /**
     * @param {Object} data
     * @returns {Promise<Object>}
     */
    async registerWindow(data) {
        let entry = await super.registerWindow(data);

        await this.sync(data.windowId);

        return entry
    }

    /**
     * @summary Tells the canvas worker where the windows lie, and where the tree stands.
     * @param {String} [windowId] The window that carries the message. A new one has to, so that its canvas can't be faster
     * @returns {Promise<void>}
     */
    async sync(windowId) {
        let me       = this,
            carrier  = me.windows.get(windowId) ?? me.getCarrierWindow(),
            entries  = [...me.windows.values()],
            renderer = carrier?.canvas?.renderer,
            dpr, glide, seats, windows, world;

        if (!renderer) {
            return
        }

        entries.forEach(entry => {
            entry.viewRect = me.computeViewRect(entry)
        });

        seats   = entries.map(({canvasId, viewRect: {height, width}}) => `${canvasId} ${width} x ${height}`).join();
        windows = entries.map(({canvasId, viewRect, windowId}) => ({canvasId, windowId, ...viewRect}));
        world   = entries.length > 1 ? me.resolveLatchedWorldRect(entries) : windows[0];
        dpr     = Math.max(...entries.map(entry => entry.dpr));

        if (entries.length < 2 || seats !== me.seats) {
            // Another window makes the tree move. A single one that changes its size takes it along
            glide    = entries.length !== me.seats.split(',').length && !Neo.config.prefersReducedMotion ? 700 : 0;
            me.frame = me.unite(entries.map(({stage, viewRect}) => stage ? {...stage, x: viewRect.x + stage.x, y: viewRect.y + stage.y} : viewRect))
        }

        me.seats = seats;

        await renderer.setWindows({
            canvasId  : me.sceneId,
            frame     : me.frame,
            glide,
            pixelRatio: Math.min(dpr, Math.sqrt(me.maxPixels / (world.height * world.width))),
            windowId  : carrier.windowId,
            windows,
            world
        })
    }

    /**
     * @param {{height: Number, width: Number, x: Number, y: Number}[]} rects
     * @returns {{height: Number, width: Number, x: Number, y: Number}} The smallest one around all of them
     * @protected
     */
    unite(rects) {
        let x = Math.min(...rects.map(rect => rect.x)),
            y = Math.min(...rects.map(rect => rect.y));

        return {
            height: Math.max(...rects.map(rect => rect.y + rect.height)) - y,
            width : Math.max(...rects.map(rect => rect.x + rect.width)) - x,
            x,
            y
        }
    }

    /**
     * @param {Object} data
     * @param {Object} [data.stage]
     */
    updateCanvasRect({stage, ...data}) {
        let entry = this.windows.get(data.windowId);

        if (entry) {
            entry.stage = stage;
            super.updateCanvasRect(data)
        }
    }
}

export default Neo.setupClass(DeskCoordinator);
