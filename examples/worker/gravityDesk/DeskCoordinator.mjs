import Base          from '../../../src/core/Base.mjs';
import {deskRoles}   from './deskRoles.mjs';
import WindowManager from '../../../src/manager/Window.mjs';

/**
 * @summary Routes each overview and its popups through their own Canvas Worker group.
 * The App Worker owns screen geometry and sends one layout to the overview's worker.
 * @class Neo.examples.worker.gravityDesk.DeskCoordinator
 * @extends Neo.core.Base
 * @singleton
 */
class DeskCoordinator extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.DeskCoordinator'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.DeskCoordinator',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /** @member {Map} windows Registered panels by window id. */
    windows = new Map()

    /**
     * @summary Listens for geometry changes and native closes once per shared App Worker.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        WindowManager.on('positionchange', me.onPositionChange, me);
        Neo.currentWorker.on('disconnect', me.onDisconnect, me)
    }

    /**
     * @summary Owns the movement poll only while the camera belongs to a desk.
     * @param {String} windowId
     * @param {Boolean} enabled
     */
    observe(windowId, enabled) {
        Neo.main.addon.WindowPosition.setConfigs({
            intervalTime   : 16,
            observeMovement: enabled,
            observeResize  : enabled,
            windowId
        }).catch(error => {
            if (!Neo.currentWorker.isDeparture(error, windowId)) {
                throw error
            }
        })
    }

    /**
     * @summary Retires a popup even if it closed without running its component destructor.
     * @param {Object} event
     */
    onDisconnect({windowId}) {
        let panel = this.windows.get(windowId);

        panel && this.unregister(panel, true)
    }

    /**
     * @summary The manager already accounts for browser chrome and secondary screens.
     * @param {Object} event
     */
    onPositionChange({windowId}) {
        let panel = this.windows.get(windowId);

        if (panel?.surface) {
            this.sync(panel.ownerId)
        }
    }

    /**
     * @summary Opens one named popup per role from a user click. Repeated clicks focus it.
     * @param {Neo.examples.worker.gravityDesk.DeskWindow} owner
     * @param {String} role
     * @returns {Promise<String>} Empty on success, otherwise a recovery hint.
     */
    async open(owner, role) {
        let me         = this,
            {windowId} = owner,
            windowName = owner.id + '-' + role;

        if (me.raise(owner, role)) {
            let focused = await Neo.Main.windowFocus({windowId, windowName});

            return focused ? '' : 'Select ' + deskRoles[role].label + ' from your browser’s Window menu.'
        }

        let {screen} = await Neo.Main.getWindowData({windowId}),
            desk     = WindowManager.get(windowId)?.innerRect,
            table    = role === 'ephemeris',
            width    = table ? 940 : 410,
            height   = table ? 390 : 410,
            slot     = {star: -1, blackHole: 0, planet: 1, telescope: -.5, ephemeris: 0}[role],
            center   = desk ? desk.x + desk.width / 2 : screen.availLeft + screen.availWidth / 2,
            spacing  = Math.max(width, Math.min(470, ((desk?.width ?? screen.availWidth) - width) / 2 - 8)),
            start    = (desk?.y ?? screen.availTop) + 128,
            x        = center + slot * spacing - width / 2,
            y        = table ? screen.availTop + screen.availHeight - height - 24 : start + (role === 'telescope' ? 240 : 0),
            left     = Math.round(Math.max(screen.availLeft, Math.min(x, screen.availLeft + screen.availWidth - width))),
            top      = Math.round(Math.max(screen.availTop, Math.min(y, screen.availTop + screen.availHeight - height)));

        if (me.windows.get(windowId) !== owner) {
            return ''
        }

        let params = new URLSearchParams({desk: role, owner: windowId, theme: owner.getTheme()}),
            opened = await Neo.Main.windowOpen({
                url           : './index.html?' + params,
                windowFeatures: `popup=yes,width=${width},height=${height},left=${left},top=${top}`,
                windowId,
                windowName
            });

        if (opened) {
            if (me.windows.get(windowId) === owner) {
                owner.names.add(windowName)
            } else {
                await Neo.Main.windowClose({names: [windowName], windowId})
            }
        }

        return opened ? '' : 'Allow popups for this site and try again.'
    }

    /**
     * @summary Publishes the same worker sample to the role HUDs and the detached grid.
     * @param {String} ownerId
     * @param {Object} status
     */
    publish(ownerId, status) {
        for (let panel of this.windows.values()) {
            if (panel.ownerId === ownerId && !panel.isDestroyed) {
                panel.updateStatus(status)
            }
        }
    }

    /**
     * @summary Clicking the launcher raises its browser window above the popups. Ask the
     * opener to raise its live companions together, leaving the selected role for last.
     * @param {Neo.examples.worker.gravityDesk.DeskWindow} owner
     * @param {String} [role]
     * @returns {Boolean} Whether the selected role is already open
     */
    raise(owner, role) {
        let {windowId} = owner,
            existing   = false;

        for (let panel of this.windows.values()) {
            if (panel.ownerId !== windowId || panel === owner) {
                continue
            }

            if (panel.deskRole === role) {
                existing = true
            } else {
                // Do not wait for each focus check. The next window can already have taken focus.
                Neo.Main.windowFocus({windowId, windowName: owner.id + '-' + panel.deskRole}).catch(error => {
                    if (!Neo.currentWorker.isDeparture(error, windowId)) {
                        throw error
                    }
                })
            }
        }

        return existing
    }

    /**
     * @summary Observes native movement only in windows that supply a desktop camera.
     * @param {Neo.examples.worker.gravityDesk.DeskWindow} panel
     */
    register(panel) {
        let {deskRole, windowId} = panel;

        this.windows.set(windowId, panel);

        if (deskRole !== 'ephemeris') {
            this.observe(windowId, true)
        }
    }

    /**
     * @summary Sends measured CSS rectangles only for canvases belonging to this desk.
     * @param {String} ownerId
     */
    sync(ownerId) {
        let me      = this,
            carrier = me.windows.get(ownerId)?.surface,
            views   = [];

        if (!carrier?.isCanvasReady) {
            return
        }

        for (let panel of me.windows.values()) {
            if (panel.ownerId !== ownerId) {
                continue
            }

            let {deskRole: role, surface, windowId} = panel,
                rect                                = surface?.canvasRect,
                inner                               = WindowManager.get(windowId)?.innerRect;

            if (surface?.isCanvasReady && inner && rect?.width > 0 && rect.height > 0) {
                views.push({canvasId: surface.getCanvasId(), rect: me.viewRect(inner, rect), role, windowId})
            }
        }

        carrier.renderer.setDeskState({views, windowId: ownerId}).catch(error => {
            if (!Neo.currentWorker.isDeparture(error, ownerId)) {
                throw error
            }
        })
    }

    /**
     * @summary Ignores duplicate disconnect and destroy notifications. Only the overview
     * closes its own popups, leaving other Gravity Desk sessions alone.
     * @param {Neo.examples.worker.gravityDesk.DeskWindow} panel
     * @param {Boolean} [departed=false]
     */
    unregister(panel, departed=false) {
        let me                  = this,
            {windowId, ownerId} = panel;

        if (me.windows.get(windowId) !== panel) {
            return
        }

        me.windows.delete(windowId);

        if (windowId === ownerId) {
            if (!departed) {
                me.observe(windowId, false)
            }

            for (let child of me.windows.values()) {
                if (child.ownerId === ownerId) {
                    me.windows.delete(child.windowId);
                    if (child.surface) {
                        me.observe(child.windowId, false)
                    }

                    child.endSession()
                }
            }

            if (!departed && panel.names.size) {
                Neo.Main.windowClose({names: [...panel.names], windowId})
            }

            panel.names.clear()
        } else {
            me.sync(ownerId)
        }
    }

    /**
     * @summary Converts the canvas origin inside its viewport to absolute desktop CSS pixels.
     * @param {Object} inner
     * @param {Object} rect
     * @returns {Object}
     */
    viewRect(inner, rect) {
        return {height: rect.height, width: rect.width, x: inner.x + rect.left, y: inner.y + rect.top}
    }
}

export default Neo.setupClass(DeskCoordinator);
