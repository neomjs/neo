import Base          from '../../src/core/Base.mjs';
import WindowManager from '../../src/manager/Window.mjs';

/**
 * @summary Shared SharedWorker desk coordinator base for multi-window Across-the-Desk worker examples.
 *
 * Centralizes cross-window desktop geometry tracking (`Neo.manager.Window` + `WindowPosition`), canvas
 * DOM offset reconciliation, Wayland / headless same-origin virtual-offset staggering, latched desktop
 * world bounding-box calculation, generation-fenced popup spawning and teardown, surviving-carrier
 * dispatch, and telemetry polling lifecycle so concrete examples supply only domain-specific roles,
 * payload assembly, and telemetry fan-out.
 *
 * @class Neo.examples.worker.DeskCoordinatorBase
 * @extends Neo.core.Base
 * @abstract
 */
class DeskCoordinatorBase extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.DeskCoordinatorBase'
         * @protected
         */
        className: 'Neo.examples.worker.DeskCoordinatorBase',
        /**
         * Fallback window role used when an unknown role key is requested.
         * @member {String} defaultRole='window'
         * @protected
         */
        defaultRole: 'window',
        /**
         * Fallback opener width when staggering same-origin windows before `innerRect` arrives.
         * @member {Number} defaultSameOriginBaseWidth=420
         * @protected
         */
        defaultSameOriginBaseWidth: 420,
        /**
         * Default desktop bounding box returned when no canvas-bearing surfaces are registered.
         * @member {Object} defaultWorldRect={height:520,width:1200,x:0,y:0}
         * @protected
         */
        defaultWorldRect: {height: 520, width: 1200, x: 0, y: 0},
        /**
         * Horizontal world padding around active desk windows in CSS pixels.
         * @member {Number} deskMarginX=120
         * @protected
         */
        deskMarginX: 120,
        /**
         * Vertical world padding around active desk windows in CSS pixels.
         * @member {Number} deskMarginY=140
         * @protected
         */
        deskMarginY: 140,
        /**
         * Minimum inner clearance from the latched `worldRect` border before bounds expand.
         * @member {Number} edgeTrigger=36
         * @protected
         */
        edgeTrigger: 36,
        /**
         * Minimum latched world height in CSS pixels.
         * @member {Number} minWorldHeight=460
         * @protected
         */
        minWorldHeight: 460,
        /**
         * Minimum latched world width in CSS pixels.
         * @member {Number} minWorldWidth=780
         * @protected
         */
        minWorldWidth: 780,
        /**
         * Default gap between spawned desk popups in CSS pixels.
         * @member {Number} popupGap=36
         * @protected
         */
        popupGap: 36,
        /**
         * Prefix used for spawned popup `window.name` identifiers.
         * @member {String} popupNamePrefix='neo-desk'
         * @protected
         */
        popupNamePrefix: 'neo-desk',
        /**
         * Offset step applied to repeated spawns of the same role in CSS pixels.
         * @member {Number} repeatPopupOffset=36
         * @protected
         */
        repeatPopupOffset: 36,
        /**
         * Shrink ratio threshold above which an oversized latched `worldRect` re-tightens.
         * @member {Number} shrinkFactor=1.6
         * @protected
         */
        shrinkFactor: 1.6,
        /**
         * Polling cadence in milliseconds for `pollTelemetry()`.
         * @member {Number} telemetryIntervalMs=125
         * @protected
         */
        telemetryIntervalMs: 125
    }

    /**
     * @member {Number} nextPopupSeq=0
     * @protected
     */
    nextPopupSeq = 0
    /**
     * @member {Number} openGeneration=0
     * @protected
     */
    openGeneration = 0
    /**
     * @member {Neo.container.Viewport|null} ownerViewport=null
     * @protected
     */
    ownerViewport = null
    /**
     * @member {String|null} ownerWindowId=null
     * @protected
     */
    ownerWindowId = null
    /**
     * Count of spawned popups per role not yet registered in `windows`, keeping repeated opens staggered.
     * @member {Map<String, Number>} pendingRoleCounts
     * @protected
     */
    pendingRoleCounts = new Map()
    /**
     * @member {Boolean} sameOriginDetected=false
     * @protected
     */
    sameOriginDetected = false
    /**
     * @member {Set<String>} spawnedWindowNames
     * @protected
     */
    spawnedWindowNames = new Set()
    /**
     * @member {Number|null} telemetryTimer=null
     * @protected
     */
    telemetryTimer = null
    /**
     * @member {String} theme='dark'
     * @protected
     */
    theme = 'dark'
    /**
     * @member {Map<String, Object>} windows
     */
    windows = new Map()
    /**
     * @member {Object|null} worldRect=null
     */
    worldRect = null

    /**
     * @summary Wires global window-position and worker-disconnect listeners once for the SharedWorker lifetime.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        WindowManager.on('positionchange', me.onWindowPositionChange, me);
        Neo.currentWorker?.on('disconnect', me.onWindowDisconnect, me)
    }

    /**
     * @summary Builds the domain-specific payload pushed to `DeskRenderer.setDeskState()`.
     * @returns {Object}
     * @protected
     */
    buildDeskState() {
        return {surfaces: [], worldRect: this.defaultWorldRect}
    }

    /**
     * @summary Invalidates pending popup opens and closes all confirmed desk popups owned by this session.
     * @param {String} openerWindowId
     */
    closeAllPopups(openerWindowId) {
        let me    = this,
            names = Array.from(me.spawnedWindowNames);

        me.openGeneration++;
        me.spawnedWindowNames.clear();
        me.pendingRoleCounts.clear();

        if (names.length && typeof Neo.Main?.windowClose === 'function') {
            Neo.Main.windowClose({names, windowId: openerWindowId})
        }
    }

    /**
     * @summary Computes the desktop `(left, top)` screen coordinates for a newly spawned role popup.
     * @param {Object} data
     * @param {Number} data.baseX
     * @param {Number} data.baseY
     * @param {Number} data.outerH
     * @param {Number} data.outerW
     * @param {Number} data.repeatIndex
     * @param {String} data.role
     * @param {Number} data.seq
     * @param {{height: Number, width: Number}} data.size
     * @param {Object} data.spec
     * @returns {{left: Number, top: Number}}
     * @protected
     */
    computePopupCoords({baseX, baseY, outerH, outerW, repeatIndex, size, spec}) {
        let me     = this,
            slot   = Math.max(0, (spec?.slot || 1) - 1),
            offset = repeatIndex * me.repeatPopupOffset;

        return {
            left: Math.round(baseX + outerW + me.popupGap + slot * (size.width + me.popupGap) + offset),
            top : Math.max(0, Math.round(baseY + (outerH - size.height) * 0.5 + offset))
        }
    }

    /**
     * @summary Computes a desk window's desktop CSS-pixel rectangle from `innerRect`, `canvasRect`, and virtual offset.
     * @param {Object} entry
     * @returns {{height: Number, width: Number, x: Number, y: Number}}
     */
    computeViewRect(entry) {
        let fallback = this.getPopupSize(entry.role),
            inner    = entry.innerRect  || {height: fallback.height, width: fallback.width, x: 0, y: 0},
            rect     = entry.canvasRect || {height: inner.height, left: 0, top: 0, width: inner.width},
            off      = entry.virtualOffset || {x: 0, y: 0};

        return {
            height: Math.max(1, Math.round(rect.height || inner.height || fallback.height)),
            width : Math.max(1, Math.round(rect.width  || inner.width  || fallback.width)),
            x     : Math.round(inner.x + (rect.left || 0) + off.x),
            y     : Math.round(inner.y + (rect.top  || 0) + off.y)
        }
    }

    /**
     * @summary Counts active and pending popup instances of `role` so repeated opens stagger cleanly.
     * @param {String} role
     * @returns {Number}
     * @protected
     */
    countRoleInstances(role) {
        let me    = this,
            count = me.pendingRoleCounts.get(role) || 0;

        for (let entry of me.windows.values()) {
            if (entry.role === role) {
                count++
            }
        }

        return count
    }

    /**
     * @summary Builds the coordinator entry record stored in `windows` during `registerWindow()`.
     * @param {Object} data
     * @returns {Object}
     * @protected
     */
    createWindowEntry({canvas=null, canvasRect=null, dpr=1, innerRect, isPrimary=false, onTelemetry=null, role, windowId}) {
        return {
            canvas,
            canvasId           : canvas?.id || null,
            canvasRect,
            dpr,
            innerRect,
            isPrimary,
            onTelemetry,
            role,
            viewRect           : null,
            virtualOffset      : {x: 0, y: 0},
            virtualOffsetManual: false,
            windowId
        }
    }

    /**
     * @summary Detects Wayland / headless same-origin reporting across canvas windows, staggers horizontal auto-offsets, and clears them once real origins diverge.
     * @protected
     */
    detectSameOrigin() {
        let me               = this,
            entries          = Array.from(me.windows.values()).filter(entry => me.hasCanvasForEntry(entry)),
            clearAutoOffsets = () => {
                for (let entry of entries) {
                    if (!entry.virtualOffsetManual && (entry.virtualOffset.x !== 0 || entry.virtualOffset.y !== 0)) {
                        entry.virtualOffset = {x: 0, y: 0}
                    }
                }
            };

        if (entries.length < 2) {
            me.sameOriginDetected = false;
            clearAutoOffsets();
            return
        }

        let first      = entries[0].innerRect || {x: 0, y: 0},
            sameOrigin = entries.every(entry => {
                let r = entry.innerRect || {x: 0, y: 0};

                return Math.abs(r.x - first.x) <= 2 && Math.abs(r.y - first.y) <= 2
            });

        me.sameOriginDetected = sameOrigin;

        if (!sameOrigin) {
            clearAutoOffsets();
            return
        }

        let slotIndex = 0,
            baseW     = entries[0].innerRect?.width || me.defaultSameOriginBaseWidth;

        for (let entry of entries) {
            if (!entry.virtualOffsetManual && entry.windowId !== me.ownerWindowId) {
                slotIndex++;
                if (entry.virtualOffset.x === 0 && entry.virtualOffset.y === 0) {
                    let stepW = me.getPopupSize(entry.role).width;

                    entry.virtualOffset = {
                        x: baseW + me.popupGap + (slotIndex - 1) * (stepW + me.popupGap),
                        y: 0
                    }
                }
            }
        }
    }

    /**
     * @summary Formats the `theme` URL query parameter for spawned desk popups.
     * @param {String} theme
     * @returns {String}
     * @protected
     */
    formatThemeParam(theme) {
        return theme === 'neo-theme-neo-light' || theme === 'light' ? 'neo-theme-neo-light' : 'neo-theme-neo-dark'
    }

    /**
     * @summary Returns a surviving registered window whose `DeskCanvas` renderer port is still open.
     * @returns {Object|null}
     */
    getCarrierWindow() {
        let me = this;

        if (me.ownerWindowId) {
            let owner = me.windows.get(me.ownerWindowId);

            if (owner?.canvas?.renderer) {
                return owner
            }
        }

        for (let entry of me.windows.values()) {
            if (entry.canvas?.renderer) {
                return entry
            }
        }

        return null
    }

    /**
     * @summary Resolves the owning primary viewport so spawned popups can observe its live theme config.
     * @param {String|null} [ownerWindowId=null]
     * @returns {Neo.container.Viewport|null}
     */
    getOwnerViewport(ownerWindowId=null) {
        let me = this;

        if (me.ownerViewport && !me.ownerViewport.isDestroyed) {
            return me.ownerViewport
        }

        let targetId = ownerWindowId || me.ownerWindowId;

        if (!targetId) {
            return null
        }

        return Neo.apps?.[targetId]?.mainView ||
            Object.values(Neo.apps || {}).find(app => app?.mainView?.windowId === targetId)?.mainView ||
            null
    }

    /**
     * @summary Returns default `{height, width}` dimensions for a given desk window role.
     * @param {String} role
     * @returns {{height: Number, width: Number}}
     * @protected
     */
    getPopupSize(role) {
        return {height: 360, width: 360}
    }

    /**
     * @summary Returns canonical role metadata for `role`.
     * @param {String} role
     * @returns {Object}
     */
    getRoleSpec(role) {
        let me = this;

        return me.DESK_ROLES?.[role] || me.DESK_ROLES?.[me.defaultRole] || {hasCanvas: true, slot: 1}
    }

    /**
     * @summary Returns a shallow snapshot of a registered window's coordinator entry.
     * @param {String} windowId
     * @returns {Object|null}
     */
    getWindowEntry(windowId) {
        let entry = this.windows.get(windowId);

        return entry ? {...entry} : null
    }

    /**
     * @summary Returns `true` when `entry` participates in the unified desktop canvas domain.
     * @param {Object} entry
     * @returns {Boolean}
     * @protected
     */
    hasCanvasForEntry(entry) {
        return this.getRoleSpec(entry?.role)?.hasCanvas !== false
    }

    /**
     * @summary Adjusts a window's manual virtual offset (used on Wayland / single-origin environments).
     * @param {Object} data
     * @param {Number} [data.dx=0]
     * @param {Number} [data.dy=0]
     * @param {String} data.windowId
     */
    nudgeVirtualOffset({dx=0, dy=0, windowId}) {
        let me    = this,
            entry = me.windows.get(windowId);

        if (!entry) {
            return
        }

        entry.virtualOffsetManual = true;
        entry.virtualOffset       = {
            x: (entry.virtualOffset?.x || 0) + dx,
            y: (entry.virtualOffset?.y || 0) + dy
        };

        me.sync()
    }

    /**
     * @summary Handles popup window disconnects by cleanly unregistering the departing surface.
     * @param {Object} data
     * @param {String} data.windowId
     * @protected
     */
    onWindowDisconnect({windowId}) {
        if (windowId && this.windows.has(windowId)) {
            this.unregisterWindow(windowId)
        }
    }

    /**
     * @summary Updates a window's `innerRect` whenever `WindowPosition` reports an OS drag or resize.
     * @param {Object} data
     * @param {String} data.windowId
     * @protected
     */
    onWindowPositionChange({windowId}) {
        let me    = this,
            entry = me.windows.get(windowId),
            win   = WindowManager.get(windowId);

        if (!entry || !win?.innerRect) {
            return
        }

        entry.innerRect = {
            height: win.innerRect.height,
            width : win.innerRect.width,
            x     : win.innerRect.x,
            y     : win.innerRect.y
        };

        if (me.hasCanvasForEntry(entry)) {
            me.sync()
        }
    }

    /**
     * @summary Subclass hook called after `registerWindow()` finishes adding `entry`.
     * @param {Object} entry
     * @param {Object} data
     * @protected
     */
    onWindowRegistered(entry, data) {
        if (this.hasCanvasForEntry(entry)) {
            this.sync()
        }
    }

    /**
     * @summary Subclass hook called inside `unregisterWindow()` after deleting `entry` from `windows`.
     * @param {Object}      entry
     * @param {Object|null} carrier
     * @protected
     */
    onWindowUnregistered(entry, carrier) {}

    /**
     * @summary Spawns a new Across-the-Desk OS popup window sharing the same workers, guarded by an open generation fence.
     * @param {Object} data
     * @param {String} data.openerWindowId
     * @param {String} [data.role]
     * @param {String} [data.theme='neo-theme-neo-dark']
     * @returns {Promise<String|null>}
     */
    async openDeskWindow({openerWindowId, role=this.defaultRole, theme='neo-theme-neo-dark'}) {
        let me          = this,
            gen         = me.openGeneration,
            spec        = me.getRoleSpec(role),
            size        = me.getPopupSize(role),
            seq         = ++me.nextPopupSeq,
            repeatIndex = me.countRoleInstances(role),
            winName     = `${me.popupNamePrefix}-${role}-${seq}`,
            baseX       = 80,
            baseY       = 100,
            outerW      = 540,
            outerH      = 420;

        me.pendingRoleCounts.set(role, (me.pendingRoleCounts.get(role) || 0) + 1);

        let releasePending = () => {
            let cur = me.pendingRoleCounts.get(role) || 0;

            if (cur <= 1) {
                me.pendingRoleCounts.delete(role)
            } else {
                me.pendingRoleCounts.set(role, cur - 1)
            }
        };

        if (typeof Neo.Main?.getWindowData === 'function' && openerWindowId) {
            try {
                let data = await Neo.Main.getWindowData({windowId: openerWindowId});

                if (typeof data?.screenLeft === 'number') baseX = data.screenLeft;
                if (typeof data?.screenTop  === 'number') baseY = data.screenTop;
                if (data?.outerWidth)  outerW = data.outerWidth;
                if (data?.outerHeight) outerH = data.outerHeight
            } catch { /* fall back to default coordinates */ }
        }

        if (me.openGeneration !== gen || typeof Neo.Main?.windowOpen !== 'function') {
            releasePending();
            return null
        }

        let {left, top} = me.computePopupCoords({baseX, baseY, outerH, outerW, repeatIndex, role, seq, size, spec}),
            themeParam  = me.formatThemeParam(theme),
            url         = `./index.html?desk=${encodeURIComponent(role)}&owner=${encodeURIComponent(openerWindowId)}&theme=${encodeURIComponent(themeParam)}`,
            features    = `height=${size.height},left=${left},popup=yes,top=${top},width=${size.width}`,
            opened;

        try {
            opened = await Neo.Main.windowOpen({
                url,
                windowFeatures: features,
                windowId      : openerWindowId,
                windowName    : winName
            })
        } catch {
            releasePending();
            return null
        }

        if (!opened) {
            releasePending();
            return null
        }

        if (me.openGeneration !== gen) {
            releasePending();
            if (typeof Neo.Main?.windowClose === 'function') {
                Neo.Main.windowClose({names: [winName], windowId: openerWindowId})
            }
            return null
        }

        me.spawnedWindowNames.add(winName);
        return winName
    }

    /**
     * @summary Polls live desk telemetry from `DeskRenderer`; subclasses override with domain fan-out.
     * @returns {Promise<void>}
     * @protected
     */
    async pollTelemetry() {}

    /**
     * @summary Registers a mounted desk window, arms `WindowPosition` tracking, starts polling, and invokes `onWindowRegistered()`.
     * @param {Object} data
     * @returns {Promise<Object>}
     */
    async registerWindow(data) {
        let me       = this,
            role     = data.role || me.defaultRole,
            spec     = me.getRoleSpec(role),
            fallback = me.getPopupSize(role),
            win      = WindowManager.get(data.windowId),
            rect     = win?.innerRect
                ? {height: win.innerRect.height, width: win.innerRect.width, x: win.innerRect.x, y: win.innerRect.y}
                : {height: fallback.height, width: fallback.width, x: 0, y: 0};

        if (data.isPrimary) {
            me.ownerWindowId = data.windowId
        } else {
            let pending = me.pendingRoleCounts.get(role) || 0;

            if (pending <= 1) {
                me.pendingRoleCounts.delete(role)
            } else {
                me.pendingRoleCounts.set(role, pending - 1)
            }
        }

        let entry = me.createWindowEntry({...data, innerRect: rect, role, spec});

        me.windows.set(data.windowId, entry);

        if (me.hasCanvasForEntry(entry)) {
            try {
                let addon = Neo.main?.addon?.WindowPosition || await Neo.currentWorker?.getAddon?.('WindowPosition', data.windowId);

                addon?.setConfigs?.({intervalTime: 16, observeMovement: true, observeResize: true, windowId: data.windowId})
            } catch { /* test / non-addon environment */ }
        }

        if (me.telemetryIntervalMs > 0 && me.telemetryTimer === null && me.getCarrierWindow()) {
            me.telemetryTimer = setInterval(() => me.pollTelemetry(), me.telemetryIntervalMs)
        }

        me.onWindowRegistered(entry, data);
        return entry
    }

    /**
     * @summary Latches a padded desktop world bounding box over active canvas surfaces, expanding on edge breach and shrinking past `shrinkFactor`.
     * @param {Object[]} surfaces
     * @returns {{height: Number, width: Number, x: Number, y: Number}}
     * @protected
     */
    resolveLatchedWorldRect(surfaces) {
        let me = this;

        if (!surfaces.length) {
            me.worldRect = null;
            return {...me.defaultWorldRect}
        }

        let minX = Infinity,
            minY = Infinity,
            maxX = -Infinity,
            maxY = -Infinity;

        for (let s of surfaces) {
            let r = s.viewRect;

            minX = Math.min(minX, r.x);
            minY = Math.min(minY, r.y);
            maxX = Math.max(maxX, r.x + r.width);
            maxY = Math.max(maxY, r.y + r.height)
        }

        let cur = me.worldRect;

        if (cur) {
            let insideX = minX >= cur.x + me.edgeTrigger && maxX <= cur.x + cur.width  - me.edgeTrigger,
                insideY = minY >= cur.y + me.edgeTrigger && maxY <= cur.y + cur.height - me.edgeTrigger,
                spanW   = Math.max(me.minWorldWidth,  (maxX - minX) + me.deskMarginX * 2),
                spanH   = Math.max(me.minWorldHeight, (maxY - minY) + me.deskMarginY * 2),
                tooBig  = cur.width > spanW * me.shrinkFactor || cur.height > spanH * me.shrinkFactor;

            if (insideX && insideY && !tooBig) {
                return cur
            }
        }

        let next = {
            height: Math.max(me.minWorldHeight, Math.ceil((maxY - minY) + me.deskMarginY * 2)),
            width : Math.max(me.minWorldWidth,  Math.ceil((maxX - minX) + me.deskMarginX * 2)),
            x     : Math.floor(minX - me.deskMarginX),
            y     : Math.floor(minY - me.deskMarginY)
        };

        me.worldRect = next;
        return next
    }

    /**
     * @summary Records the primary opener viewport so spawned popups can mirror live theme changes.
     * @param {Neo.container.Viewport|null} viewport
     */
    setOwnerViewport(viewport) {
        this.ownerViewport = viewport || null;

        if (viewport?.windowId) {
            this.ownerWindowId = viewport.windowId
        }
    }

    /**
     * @summary Propagates the active dark/light theme scheme to the shared `DeskRenderer`.
     * @param {String} theme
     */
    setTheme(theme) {
        let me      = this,
            carrier = me.getCarrierWindow();

        me.theme = theme === 'neo-theme-neo-light' || theme === 'light' ? 'light' : 'dark';

        if (carrier?.canvas?.renderer) {
            carrier.canvas.renderer.setTheme({theme: me.theme, windowId: carrier.windowId})
        }
    }

    /**
     * @summary Pushes the unified desktop surfaces, world frame, and domain state to `DeskRenderer`.
     */
    sync() {
        let me      = this,
            carrier = me.getCarrierWindow();

        if (!carrier?.canvas?.renderer || me.windows.size === 0) {
            return
        }

        let state = me.buildDeskState();

        carrier.canvas.renderer.setDeskState({
            ...state,
            windowId: carrier.windowId
        });
        carrier.canvas.renderer.setTheme({theme: me.theme, windowId: carrier.windowId})
    }

    /**
     * @summary Unregisters a closing desk window, evicts its canvas surface via a surviving carrier, and stops polling once no carrier remains.
     * @param {String} windowId
     */
    unregisterWindow(windowId) {
        let me    = this,
            entry = me.windows.get(windowId);

        if (!entry) {
            return
        }

        me.windows.delete(windowId);

        if (me.ownerWindowId === windowId) {
            me.ownerViewport = null;
            me.ownerWindowId = null
        }

        let carrier = me.getCarrierWindow();

        if (entry.canvasId) {
            if (carrier?.canvas?.renderer) {
                carrier.canvas.renderer.clearGraph({
                    canvasId: entry.canvasId,
                    windowId: carrier.windowId
                })
            } else if (entry.canvas?.renderer) {
                try {
                    entry.canvas.renderer.clearGraph({canvasId: entry.canvasId, windowId})
                } catch { /* closing port already disconnected */ }
            }
        }

        me.onWindowUnregistered(entry, carrier);

        if (!carrier) {
            me.worldRect = null;

            if (me.telemetryTimer !== null) {
                clearInterval(me.telemetryTimer);
                me.telemetryTimer = null
            }

            return
        }

        if (me.hasCanvasForEntry(entry)) {
            me.sync()
        }
    }

    /**
     * @summary Updates a registered window's canvas DOM offset rect and DPR after mount or resize.
     * @param {Object} data
     * @param {Object} data.canvasRect
     * @param {Number} [data.dpr]
     * @param {String} data.windowId
     */
    updateCanvasRect({canvasRect, dpr, windowId}) {
        let me    = this,
            entry = me.windows.get(windowId);

        if (!entry || !canvasRect) {
            return
        }

        entry.canvasRect = canvasRect;

        if (typeof dpr === 'number' && dpr > 0) {
            entry.dpr = dpr
        }

        me.sync()
    }
}

export default Neo.setupClass(DeskCoordinatorBase);
