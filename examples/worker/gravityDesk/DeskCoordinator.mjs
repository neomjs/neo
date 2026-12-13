import Base          from '../../../src/core/Base.mjs';
import {BODY_LIMIT}  from './presets.mjs';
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
        Neo.currentWorker.on('connect', me.onConnect, me);
        Neo.currentWorker.on('disconnect', me.onDisconnect, me)
    }

    /**
     * @summary Restore a blocked reservation only when its delayed popup joins this desk.
     * A blocked request occupies no body slot while the user considers it.
     * @param {Neo.examples.worker.gravityDesk.DeskWindow} owner
     * @param {String} windowName
     * @returns {Object|undefined}
     */
    admit(owner, windowName) {
        let {blockedPopup, popups} = owner;

        if (blockedPopup && blockedPopup.windowName === windowName) {
            popups.set(windowName, blockedPopup);
            owner.blockedPopup = null;
            owner.launchHint   = ''
        }

        return popups.get(windowName)
    }

    /**
     * @summary Some browsers report the opener's frame origin for every popup.
     * Give each camera its own position until the browser reports independent movement.
     * Once distinct, a real overlap must still be allowed.
     * @param {Neo.examples.worker.gravityDesk.DeskWindow} panel
     * @param {Object} layout
     * @returns {Object}
     */
    cameraRect(panel, {main, frame, rect}) {
        let owner = main?.outerRect,
            child = frame.outerRect;

        if (!panel.popup || !owner || !child || panel.tracksScreen) {
            return rect
        }

        if (Math.abs(owner.x - child.x) > 2 || Math.abs(owner.y - child.y) > 2) {
            panel.tracksScreen  = true;
            panel.virtualCenter = null;
            return rect
        }

        if (!panel.virtualCenter) {
            let slot = this.placement(panel.popup, main.innerRect);

            panel.virtualCenter = {x: slot.x + slot.width / 2, y: slot.y + 60 + slot.height / 2}
        }

        let {x, y} = panel.virtualCenter;

        return {...rect, x: Math.round(x - rect.width / 2), y: Math.round(y - rect.height / 2)}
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
     * @summary Bind the opener's physical handle to the reservation before a disconnect
     * removes the Window Manager's geometry. A reload renews this same handle.
     * @param {Object} event
     */
    onConnect({windowData}) {
        let route = windowData?.nativeRoute,
            popup = route && this.windows.get(route.ownerWindowId)?.popups.get(route.windowName);

        if (popup) {
            popup.nativeHandleKey = route.nativeHandleKey
        }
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
     * @summary A body gets its own handle, even when two clicks arrive before either
     * window connects. A second click on an observer focuses the original window.
     * @param {Neo.examples.worker.gravityDesk.DeskWindow} owner
     * @param {String} role
     * @returns {Promise<String>} Empty on success, otherwise a recovery hint.
     */
    async open(owner, role) {
        let me                 = this,
            {popups, windowId} = owner,
            {label, mass}      = deskRoles[role],
            prefix             = owner.id + '-' + role + '-',
            number             = 1;

        if (mass && [...popups.values()].filter(p => deskRoles[p.role].mass).length >= BODY_LIMIT - 1) {
            return 'Close a body window to add another. One place is reserved for the probe.'
        }

        while (mass && popups.has(prefix + number)) {
            number++
        }

        let windowName = prefix + number;

        me.raise(owner, windowName);

        if (popups.has(windowName)) {
            let focused = await Neo.Main.windowFocus({windowId, windowName});

            return focused ? '' : 'Select ' + label + ' from your browser’s Window menu.'
        }

        let popup = {number, role, windowName, label: number === 1 ? label : label + ' ' + number},
            opened;

        owner.blockedPopup = null;
        popups.set(windowName, popup);

        try {
            let {screen} = await Neo.Main.getWindowData({windowId});

            if (me.windows.get(windowId) !== owner) {
                return ''
            }

            let params = new URLSearchParams({desk: role, owner: windowId, popup: windowName, theme: owner.getTheme()}),
                desk   = WindowManager.get(windowId)?.innerRect || {x: screen.availLeft, y: screen.availTop, width: screen.availWidth, height: screen.availHeight};

            opened = await Neo.Main.windowOpen({
                renewNativeRouteOnReload: true,
                launchPage              : './resources/popup.html',
                url                     : './index.html?' + params,
                useTotalHeight          : false,
                windowFeatures          : me.windowFeatures(me.placement(popup, desk), screen),
                windowId,
                windowName
            });

            if (opened && me.windows.get(windowId) !== owner) {
                await Neo.Main.windowClose({names: [windowName], windowId})
            }

            if (!opened && me.windows.get(windowId) === owner) {
                owner.blockedPopup = popup;
                return 'Allow popups for this site, then show the blocked window or try again.'
            }

            return ''
        } catch (error) {
            if (!Neo.currentWorker.isDeparture(error, windowId)) {
                throw error
            }
        } finally {
            if (!opened) {
                popups.delete(windowName)
            }
        }
    }

    /**
     * @summary Fit the first row of bodies to the owner's viewport, reserving room for
     * the toolbar and browser chrome. Stagger additional pairs below the first.
     * @param {Object} popup
     * @param {Object} desk
     * @returns {Object}
     */
    placement({number, role}, desk) {
        let table   = role === 'ephemeris',
            width   = table ? Math.max(232, Math.min(940, desk.width - 16)) : Math.min(410, Math.max(232, Math.floor((desk.width - 40) / 3))),
            toolbar = (desk.width < 990 ? 166 : 120) - (desk.height <= 620 ? 56 : 0),
            height  = Math.max(230, Math.min(table ? 390 : 344, desk.height - toolbar - (table ? 76 : 130))),
            slot    = {star: -1, blackHole: 0, planet: 1, telescope: -.5, ephemeris: 0}[role],
            spacing = Math.min(width + 60, Math.max(0, (desk.width - width - 16) / 2)),
            offset  = Math.floor((number - 1) / 2) * 48,
            row     = number % 2 ? offset : height + 80 - offset,
            x       = desk.x + (desk.width - width) / 2 + slot * spacing + (slot > 0 ? -offset : offset),
            y       = desk.y + toolbar + (table ? Math.max(0, desk.height - toolbar - height - 76) : role === 'telescope' ? height / 2 : row);

        return {x: Math.round(x), y: Math.round(y), width, height}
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
     * @param {String} [exclude] Handle about to receive focus
     */
    raise(owner, exclude) {
        let {windowId} = owner;

        for (let {ownerId, popup} of this.windows.values()) {
            if (ownerId === windowId && popup && popup.windowName !== exclude) {
                Neo.Main.windowFocus({windowId, windowName: popup.windowName}).catch(error => {
                    if (!Neo.currentWorker.isDeparture(error, windowId)) {
                        throw error
                    }
                })
            }
        }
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
     * @summary A reloaded window briefly disconnects but keeps its name and handle.
     * Retire the reservation only after the opener has observed the window closing.
     * @param {Neo.examples.worker.gravityDesk.DeskWindow} owner
     * @param {Object} popup
     */
    async releasePopup(owner, popup) {
        let {popups, windowId}            = owner,
            {nativeHandleKey, windowName} = popup;

        try {
            if (nativeHandleKey && await Neo.Main.windowNativeIsClosed({nativeHandleKey, windowId}) === false) {
                return
            }

            if (popups.get(windowName) === popup) {
                popups.delete(windowName);

                if (nativeHandleKey) {
                    await Neo.Main.windowNativeReleaseClosed({nativeHandleKey, windowId, windowName})
                }
            }
        } catch (error) {
            if (!Neo.currentWorker.isDeparture(error, windowId)) {
                throw error
            }
        }
    }

    /**
     * @summary Sends measured CSS rectangles only for canvases belonging to this desk.
     * @param {String} ownerId
     */
    sync(ownerId) {
        let me      = this,
            owner   = me.windows.get(ownerId),
            carrier = owner?.surface,
            main    = WindowManager.get(ownerId),
            views   = [];

        if (!carrier?.isCanvasReady) {
            return
        }

        owner.hasVirtualViews = false;

        for (let panel of me.windows.values()) {
            if (panel.ownerId !== ownerId) {
                continue
            }

            let {deskRole: role, surface, windowId} = panel,
                rect                                = surface?.canvasRect,
                frame                               = WindowManager.get(windowId);

            if (surface?.isCanvasReady && frame?.innerRect && rect?.width > 0 && rect.height > 0) {
                let virtual = !!panel.virtualCenter,
                    view    = me.cameraRect(panel, {main, frame, rect: me.viewRect(frame.innerRect, rect)});

                if (virtual !== !!panel.virtualCenter) {
                    panel.toggleCls('gravity-virtual', !virtual)
                }

                owner.hasVirtualViews ||= !!panel.virtualCenter;
                views.push({canvasId: surface.getCanvasId(), label: panel.popup?.label, rect: view, role, windowId})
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

            if (!departed) {
                Neo.Main.windowCloseAll({windowId})
            }

            panel.popups.clear()
        } else {
            let owner = me.windows.get(ownerId);

            if (owner) {
                let popup = owner.popups.get(panel.popup.windowName);

                popup && me.releasePopup(owner, popup);
                me.sync(ownerId)
            }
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

    /**
     * @summary Bound the requested popup to the available display. The browser owns
     * the outer size. A separate resize can collapse it when geometry is masked.
     * @param {Object} rect
     * @param {Object} screen
     * @returns {String}
     */
    windowFeatures({x, y, width, height}, screen) {
        let left = Math.round(Math.max(screen.availLeft, Math.min(x, screen.availLeft + screen.availWidth - width))),
            top  = Math.round(Math.max(screen.availTop, Math.min(y, screen.availTop + screen.availHeight - height - 68)));

        return `popup=yes,width=${width},height=${height},left=${left},top=${top}`
    }
}

export default Neo.setupClass(DeskCoordinator);
