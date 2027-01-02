import Base          from '../../../src/core/Base.mjs';
import SolarGeometry from './SolarGeometry.mjs';
import WindowManager from '../../../src/manager/Window.mjs';

const SAME_ORIGIN_TOLERANCE = 2,
      POPUP_GAP             = 24;

/**
 * @summary Ties every open solar-system window into one shared desk in the App Worker.
 *
 * Keeps one desktop rectangle per window from `Neo.manager.Window`, anchors the Sun at the centre of the first
 * window's canvas, and pushes one `setDeskState()` payload to every window's canvas renderer whenever the day,
 * scale, selection or a window's place changes. A background window's visibility is recorded on the shared
 * `ViewportStateProvider`, so the run pauses only when every window is hidden and resumes from the shown day.
 * `openNextWindow()` opens the next popup beside the rightmost window of the desk.
 *
 * @class Neo.examples.worker.solarSystem.DeskCoordinator
 * @extends Neo.core.Base
 * @singleton
 */
class DeskCoordinator extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.solarSystem.DeskCoordinator'
         * @protected
         */
        className: 'Neo.examples.worker.solarSystem.DeskCoordinator',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Monotonic counter for popup window names.
     * @member {Number} nextPopupSeq=0
     * @protected
     */
    nextPopupSeq = 0
    /**
     * Owner window id of the shared provider.
     * @member {String|null} ownerWindowId=null
     * @protected
     */
    ownerWindowId = null
    /**
     * The shared owner state provider.
     * @member {Neo.examples.worker.solarSystem.ViewportStateProvider|null} provider=null
     * @protected
     */
    provider = null
    /**
     * Registered windows keyed by `windowId`.
     * @member {Map<String, Object>} windows
     */
    windows = new Map()

    /**
     * @summary Wires window-position and disconnect listeners once for the SharedWorker lifetime.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        WindowManager.on('positionchange', me.onWindowPositionChange, me);
        Neo.currentWorker?.on('disconnect', me.onWindowDisconnect, me)
    }

    /**
     * @summary Attaches the owner state provider and sends the initial desk state.
     * @param {Neo.examples.worker.solarSystem.ViewportStateProvider} provider
     */
    attachProvider(provider) {
        let me = this;

        me.provider = provider;
        provider.desk = me;
        me.sync()
    }

    /**
     * @summary Returns a window's desktop canvas rectangle, applying a same-origin virtual offset when the OS
     * reports every window at the same place.
     * @param {Object} entry Registered window
     * @returns {{height: Number, width: Number, x: Number, y: Number}}
     * @protected
     */
    computeViewRect(entry) {
        let
            canvasRect = entry.canvasRect || {height: entry.innerRect.height, left: 0, top: 0, width: entry.innerRect.width},
            offset     = entry.virtualOffset || {x: 0, y: 0},
            inner      = entry.innerRect;

        return {
            height: Math.max(1, Math.round(canvasRect.height || inner.height)),
            width : Math.max(1, Math.round(canvasRect.width  || inner.width)),
            x     : Math.round(inner.x + (canvasRect.left || 0) + offset.x),
            y     : Math.round(inner.y + (canvasRect.top  || 0) + offset.y)
        }
    }

    /**
     * @summary Staggers popups beside the owner when several windows report the same screen origin (for example
     * on Wayland or in headless Chromium), and clears the offsets once windows report distinct places.
     * @protected
     */
    detectSameOrigin() {
        let me      = this,
            entries = [...me.windows.values()],
            clear   = () => entries.forEach(entry => {entry.virtualOffset = {x: 0, y: 0}});

        if (entries.length < 2) {
            clear();
            return
        }

        let first      = entries[0].innerRect,
            sameOrigin = entries.every(entry =>
                Math.abs(entry.innerRect.x - first.x) <= SAME_ORIGIN_TOLERANCE &&
                Math.abs(entry.innerRect.y - first.y) <= SAME_ORIGIN_TOLERANCE);

        if (!sameOrigin) {
            clear();
            return
        }

        let slot = 0;

        entries.forEach(entry => {
            if (entry.windowId === me.ownerWindowId) {
                entry.virtualOffset = {x: 0, y: 0};
                return
            }

            slot++;
            entry.virtualOffset = {
                x: Math.round(first.width + POPUP_GAP + (slot - 1) * (entry.innerRect.width + POPUP_GAP)),
                y: 0
            }
        })
    }

    /**
     * @summary Builds the payload sent to `DeskRenderer.setDeskState()`.
     * @returns {Object}
     * @protected
     */
    buildDeskState() {
        let me       = this,
            provider = me.provider;

        me.detectSameOrigin();

        let views      = [],
            ownerEntry = null;

        for (let entry of me.windows.values()) {
            let viewRect = me.computeViewRect(entry);

            entry.viewRect = viewRect;
            views.push({canvasId: entry.canvasId, viewRect, windowId: entry.windowId});

            if (entry.windowId === me.ownerWindowId || entry.isOwner) {
                ownerEntry = entry
            }
        }

        let visibleScale = ownerEntry
            ? SolarGeometry.visibleScaleFor(ownerEntry.viewRect)
            : SolarGeometry.visibleScale;

        if (provider) {
            provider.visibleScale = visibleScale
        }

        return {
            bodies    : provider?.getData('bodies') || [],
            day       : provider?.getData('day'),
            scaleMode : provider?.getData('scaleMode') || 'visible',
            selectedId: provider?.getData('selectedId') ?? null,
            sun       : provider?.getData('sun') || {x: 0, y: 0},
            visibleScale,
            views
        }
    }

    /**
     * @summary Returns the rightmost desktop edge among registered windows, or `null` without windows.
     * @returns {{bottom: Number, right: Number, top: Number}|null}
     * @protected
     */
    deskBounds() {
        let me = this, bounds = null;

        for (let entry of me.windows.values()) {
            let viewRect = entry.viewRect || me.computeViewRect(entry);
            bounds = bounds
                ? {
                    bottom: Math.max(bounds.bottom, viewRect.y + viewRect.height),
                    right : Math.max(bounds.right,  viewRect.x + viewRect.width),
                    top   : Math.min(bounds.top,    viewRect.y)
                }
                : {bottom: viewRect.y + viewRect.height, right: viewRect.x + viewRect.width, top: viewRect.y}
        }

        return bounds
    }

    /**
     * @summary Called by the owner provider whenever shared state changes; pushes the new desk state to windows.
     * @param {String} key Changed data key
     */
    onProviderChange(key) {
        this.sync()
    }

    /**
     * @summary Removes a departed window from the desk and redraws the rest.
     * @param {Object} data
     * @param {String} data.windowId
     * @protected
     */
    onWindowDisconnect({windowId}) {
        let me    = this,
            entry = me.windows.get(windowId);

        if (!entry) {
            return
        }

        me.windows.delete(windowId);
        me.provider && !me.provider.isDestroyed && me.provider.forgetWindow(windowId);

        if (entry.isOwner) {
            me.ownerWindowId = null
        }

        me.sync()
    }

    /**
     * @summary Updates a window's desktop position when the browser reports movement or resize.
     * @param {Object} data
     * @param {String} data.windowId
     * @protected
     */
    onWindowPositionChange({windowId}) {
        let me    = this,
            entry = me.windows.get(windowId),
            frame = WindowManager.get(windowId)?.innerRect;

        if (!entry || !frame) {
            return
        }

        entry.innerRect = {height: frame.height, width: frame.width, x: frame.x, y: frame.y};
        me.sync()
    }

    /**
     * @summary Opens the next popup window beside the rightmost window of this desk.
     * @param {Object} data
     * @param {String} [data.callerWindowId] Window that clicked; defaults to the owner
     * @param {String} [data.theme='neo-theme-neo-dark'] Theme for the new window
     * @returns {Promise<String|null>} The new window's name, or `null` when refused
     */
    async openNextWindow({callerWindowId, theme='neo-theme-neo-dark'} = {}) {
        let me     = this,
            owner  = me.windows.get(me.ownerWindowId) || [...me.windows.values()][0],
            bounds = me.deskBounds(),
            opener = callerWindowId || me.ownerWindowId || owner?.windowId,
            base   = owner?.innerRect || {height: 760, width: 560},
            width  = Math.max(360, Math.min(560, Math.round(base.width))),
            height = Math.max(440, Math.min(760, Math.round(base.height))),
            left   = bounds ? Math.round(bounds.right + POPUP_GAP) : 80,
            top    = bounds ? Math.round(bounds.top) : 80;

        if (!opener || typeof Neo.Main?.windowOpen !== 'function') {
            return null
        }

        let
            windowName = `solar-system-${me.ownerWindowId || 'desk'}-${++me.nextPopupSeq}`,
            themeParam = theme === 'neo-theme-neo-light' || theme === 'light' ? 'neo-theme-neo-light' : 'neo-theme-neo-dark',
            url        = `./index.html?desk=1&owner=${encodeURIComponent(me.ownerWindowId || opener)}&theme=${encodeURIComponent(themeParam)}`,
            opened;

        try {
            opened = await Neo.Main.windowOpen({
                url,
                windowFeatures: `height=${height},left=${left},popup=yes,top=${top},width=${width}`,
                windowId      : opener,
                windowName
            })
        } catch {
            return null
        }

        return opened ? windowName : null
    }

    /**
     * @summary Picks the body under a local canvas point of `windowId` and selects it on the shared provider.
     * @param {Object} data
     * @param {Number} data.localX Canvas-local x in CSS pixels
     * @param {Number} data.localY Canvas-local y in CSS pixels
     * @param {String} data.windowId
     * @returns {String|null} Selected planet id
     */
    pick({localX, localY, windowId}) {
        let me    = this,
            entry = me.windows.get(windowId),
            rect  = entry ? me.computeViewRect(entry) : null;

        if (!me.provider || !rect) {
            return null
        }

        return me.provider.pick({x: rect.x + localX, y: rect.y + localY})
    }

    /**
     * @summary Registers a window's canvas with the desk, anchors the Sun on the first canvas, and syncs.
     * @param {Object} data
     * @param {Object} data.canvas The `SolarCanvas` host
     * @param {String} data.canvasId
     * @param {String} [data.windowId]
     * @param {Boolean} [data.isOwner=false]
     */
    async registerWindow({canvas, canvasId, windowId, isOwner=false}) {
        let me    = this,
            frame = WindowManager.get(windowId)?.innerRect,
            inner = frame
                ? {height: frame.height, width: frame.width, x: frame.x, y: frame.y}
                : {height: 640, width: 480, x: 0, y: 0};

        if (!frame && typeof Neo.Main?.getWindowData === 'function' && windowId) {
            try {
                let data = await Neo.Main.getWindowData({windowId});

                if (data?.innerWidth && data?.innerHeight) {
                    let chromeTop = Math.max(0, (data.outerHeight || data.innerHeight) - data.innerHeight - 12);

                    inner = {
                        height: data.innerHeight,
                        width : data.innerWidth,
                        x     : Number.isFinite(data.screenLeft) ? data.screenLeft : 0,
                        y     : Number.isFinite(data.screenTop)  ? data.screenTop + chromeTop : 0
                    }
                }
            } catch { /* fall back to the default frame */ }
        }

        let entry = me.windows.get(windowId) || {virtualOffset: {x: 0, y: 0}};

        Object.assign(entry, {canvas, canvasId, innerRect: inner, isOwner, viewRect: null, windowId});
        me.windows.set(windowId, entry);

        if (isOwner) {
            me.ownerWindowId = windowId
        }

        try {
            let addon = Neo.main?.addon?.WindowPosition || await Neo.currentWorker?.getAddon?.('WindowPosition', windowId);

            addon?.setConfigs?.({intervalTime: 16, observeMovement: true, observeResize: true, windowId})
        } catch { /* tests and hosts without WindowPosition */ }

        if (me.provider && isOwner && !me.provider.getData('hasSun')) {
            let rect = me.computeViewRect(entry);

            me.provider.setData({
                hasSun: true,
                sun   : {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2}
            })
        }

        me.sync();
        return entry
    }

    /**
     * @summary Pushes the current desk state to every registered window's canvas renderer.
     */
    sync() {
        let me = this;

        if (!me.provider) {
            return
        }

        let state = me.buildDeskState();

        for (let entry of me.windows.values()) {
            if (entry.canvas?.isCanvasReady && entry.canvas.renderer?.setDeskState) {
                entry.canvas.renderer.setDeskState({...state, canvasId: entry.canvasId, windowId: entry.windowId})
            }
        }
    }

    /**
     * @summary Updates a window's measured canvas DOM rectangle and device pixel ratio after mount or resize.
     * @param {Object} data
     * @param {Object} data.canvasRect
     * @param {Number} [data.dpr]
     * @param {String} data.windowId
     */
    updateCanvasRect({canvasRect, dpr, windowId}) {
        let entry = this.windows.get(windowId);

        if (!entry || !canvasRect) {
            return
        }

        entry.canvasRect = {height: canvasRect.height, left: canvasRect.left, top: canvasRect.top, width: canvasRect.width};

        if (dpr > 0) {
            entry.dpr = dpr
        }

        this.sync()
    }
}

export default Neo.setupClass(DeskCoordinator);
