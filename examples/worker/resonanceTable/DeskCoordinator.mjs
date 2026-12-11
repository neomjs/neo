import Base          from '../../../src/core/Base.mjs';
import WindowManager from '../../../src/manager/Window.mjs';

const
    DESK_MARGIN_X = 180,
    DESK_MARGIN_Y = 160,
    EDGE_TRIGGER  = 50,
    POPUP_GAP     = 34,
    POPUP_SIZE    = 360;

const DESK_ROLES = {
    hydrophone: {
        badge  : 'Hydrophone',
        element: {angle: 0, channel: 'A', kind: 'probe', label: 'Desk Hydrophone', radius: 18},
        localFx: 0.48,
        localFy: 0.50,
        slot   : 2
    },
    lens: {
        badge  : 'Lens',
        element: {angle: 0, height: 250, kind: 'lens', label: 'Refractive Lens', refractiveIndex: 1.85, width: 92},
        localFx: 0.50,
        localFy: 0.50,
        slot   : 1
    },
    slit: {
        badge  : 'Slit Barrier',
        element: {angle: 0, kind: 'baffle', label: 'Double-Slit Barrier', length: 300, slitCount: 2, slitGap: 92, slitWidth: 44, thickness: 16},
        localFx: 0.50,
        localFy: 0.50,
        slot   : 1
    },
    source: {
        badge  : 'Source',
        element: {amplitude: 1.9, angle: 0, frequency: 0.34, kind: 'emitter', label: 'Desk Wave Source', phase: 0, radius: 20},
        localFx: 0.52,
        localFy: 0.50,
        slot   : 0
    }
};

/**
 * @summary SharedWorker coordinator mapping open Resonance Table OS windows into one continuous wave tank.
 *
 * Tracks each registered window's live screen-space `innerRect` via `WindowPosition` and `Neo.manager.Window`,
 * combines it with each window's canvas DOM offset, maintains a latched padded desktop world frame whose live
 * wave field remaps continuously across bounds expansions or shifts, pushes unified apparatus coordinates to
 * `DeskRenderer`, and distributes live hydrophone RMS / phase telemetry back to each `DeskWindow`.
 *
 * @class Neo.examples.worker.resonanceTable.DeskCoordinator
 * @extends Neo.core.Base
 * @singleton
 */
class DeskCoordinator extends Base {
    /**
     * Canonical per-role apparatus defaults and HUD badges.
     * @member {Object} DESK_ROLES
     * @static
     */
    static DESK_ROLES = DESK_ROLES

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.resonanceTable.DeskCoordinator'
         * @protected
         */
        className: 'Neo.examples.worker.resonanceTable.DeskCoordinator',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Canonical per-role apparatus defaults and HUD badges.
     * @member {Object} DESK_ROLES
     */
    DESK_ROLES = DESK_ROLES
    /** @member {Number} damping=0.0014 */
    damping = 0.0014
    /** @member {Number} nextPopupSeq=0 */
    nextPopupSeq = 0
    /** @member {Number} openGeneration=0 */
    openGeneration = 0
    /** @member {Neo.container.Viewport|null} ownerViewport=null */
    ownerViewport = null
    /** @member {String|null} ownerWindowId=null */
    ownerWindowId = null
    /** @member {Boolean} sameOriginDetected=false */
    sameOriginDetected = false
    /** @member {Set<String>} spawnedWindowNames */
    spawnedWindowNames = new Set()
    /** @member {Number|null} telemetryTimer=null */
    telemetryTimer = null
    /** @member {String} theme='dark' */
    theme = 'dark'
    /** @member {Map<String, Object>} windows */
    windows = new Map()
    /** @member {Object|null} worldRect=null */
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
     * @summary Injects a Gaussian ripple impulse from local canvas coordinates of `windowId`.
     * @param {Object} data
     * @param {Number} data.localX
     * @param {Number} data.localY
     * @param {String} data.windowId
     */
    addImpulseAt({localX, localY, windowId}) {
        let me      = this,
            entry   = me.windows.get(windowId),
            carrier = me.getCarrierWindow();

        if (!entry || !carrier?.canvas?.renderer) {
            return
        }

        let vr = me.computeViewRect(entry);

        carrier.canvas.renderer.addImpulse({
            radius  : 20,
            strength: 1.5,
            windowId: carrier.windowId,
            x       : vr.x + localX,
            y       : vr.y + localY
        })
    }

    /**
     * @summary Builds the canonical `{elements, resetWave, surfaces, worldRect}` payload for `DeskRenderer`.
     * @returns {Object}
     */
    buildDeskState() {
        let me       = this,
            elements = [],
            surfaces = [];

        me.detectSameOrigin();

        for (let entry of me.windows.values()) {
            let spec     = DESK_ROLES[entry.role] || DESK_ROLES.slit,
                viewRect = me.computeViewRect(entry);

            entry.viewRect = viewRect;

            if (!entry.userMoved) {
                entry.localX = Math.round(viewRect.width  * spec.localFx);
                entry.localY = Math.round(viewRect.height * spec.localFy)
            }

            let worldEl = {
                ...entry.element,
                id: `desk-${entry.windowId}`,
                x : viewRect.x + entry.localX,
                y : viewRect.y + entry.localY
            };

            elements.push(worldEl);

            if (entry.canvas) {
                entry.canvas.localElement = {
                    ...worldEl,
                    x: entry.localX,
                    y: entry.localY
                }
            }

            surfaces.push({
                canvasId: entry.canvasId,
                dpr     : entry.dpr || 1,
                role    : entry.role,
                viewRect,
                windowId: entry.windowId
            })
        }

        let {resetWave, worldRect} = me.resolveWorldRect(surfaces);

        return {
            damping  : me.damping,
            elements,
            resetWave,
            surfaces,
            worldRect
        }
    }

    /**
     * @summary Clears active waves across the shared desktop PDE field without moving windows.
     */
    clearWave() {
        let carrier = this.getCarrierWindow();

        if (carrier?.canvas?.renderer) {
            carrier.canvas.renderer.clearWave({windowId: carrier.windowId})
        }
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

        if (names.length && typeof Neo.Main?.windowClose === 'function') {
            Neo.Main.windowClose({names, windowId: openerWindowId})
        }
    }

    /**
     * @summary Computes a desk window's desktop CSS-pixel rectangle from `innerRect`, `canvasRect`, and fallback offset.
     * @param {Object} entry
     * @returns {{height: Number, width: Number, x: Number, y: Number}}
     */
    computeViewRect(entry) {
        let inner = entry.innerRect || {height: POPUP_SIZE, width: POPUP_SIZE, x: 0, y: 0},
            rect  = entry.canvasRect || {height: inner.height, left: 0, top: 0, width: inner.width},
            off   = entry.virtualOffset || {x: 0, y: 0};

        return {
            height: Math.max(1, Math.round(rect.height || inner.height || POPUP_SIZE)),
            width : Math.max(1, Math.round(rect.width  || inner.width  || POPUP_SIZE)),
            x     : Math.round(inner.x + (rect.left || 0) + off.x),
            y     : Math.round(inner.y + (rect.top  || 0) + off.y)
        }
    }

    /**
     * @summary Detects Wayland / headless same-origin reporting, assigns staggered virtual offsets when needed, and clears automatic offsets once real origins diverge.
     * @protected
     */
    detectSameOrigin() {
        let me               = this,
            entries          = Array.from(me.windows.values()),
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
            sameOrigin = entries.every(e => {
                let r = e.innerRect || {x: 0, y: 0};
                return Math.abs(r.x - first.x) <= 2 && Math.abs(r.y - first.y) <= 2
            });

        me.sameOriginDetected = sameOrigin;

        if (!sameOrigin) {
            clearAutoOffsets();
            return
        }

        let slotIndex = 0;

        for (let entry of entries) {
            if (!entry.virtualOffsetManual && entry.windowId !== me.ownerWindowId) {
                slotIndex++;
                if (entry.virtualOffset.x === 0 && entry.virtualOffset.y === 0) {
                    let baseW = entries[0].innerRect?.width || 420;
                    entry.virtualOffset = {
                        x: baseW + POPUP_GAP + (slotIndex - 1) * (POPUP_SIZE + POPUP_GAP),
                        y: 0
                    }
                }
            }
        }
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
     * @param {String|null} [ownerWindowId]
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
     * @summary Returns the canonical role specification (`badge`, `element`, `localFx`, `localFy`, `slot`).
     * @param {String} role
     * @returns {Object}
     */
    getRoleSpec(role) {
        return DESK_ROLES[role] || DESK_ROLES.slit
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
     * @summary Moves or updates parameters of a window's local apparatus element and syncs `DeskRenderer`.
     * @param {Object} data
     * @param {Number} [data.angleDelta]
     * @param {Number} [data.localX]
     * @param {Number} [data.localY]
     * @param {String} data.windowId
     */
    mutateWindowElement({angleDelta, localX, localY, windowId}) {
        let me    = this,
            entry = me.windows.get(windowId);

        if (!entry) {
            return
        }

        if (typeof localX === 'number' && typeof localY === 'number') {
            entry.localX    = localX;
            entry.localY    = localY;
            entry.userMoved = true
        }

        if (typeof angleDelta === 'number') {
            entry.element = {
                ...entry.element,
                angle: ((entry.element.angle || 0) + angleDelta + 360) % 360
            }
        }

        me.sync()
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

        me.sync()
    }

    /**
     * @summary Spawns a new Resonance Table Across-the-Desk OS popup window sharing the same workers.
     * @param {Object} data
     * @param {String} data.openerWindowId
     * @param {String} [data.role='slit']
     * @param {String} [data.theme='neo-theme-neo-dark']
     * @returns {Promise<String|null>}
     */
    async openDeskWindow({openerWindowId, role='slit', theme='neo-theme-neo-dark'}) {
        let me      = this,
            gen     = me.openGeneration,
            spec    = DESK_ROLES[role] || DESK_ROLES.slit,
            seq     = ++me.nextPopupSeq,
            winName = `resonance-desk-${role}-${seq}`,
            left    = 80 + spec.slot * (POPUP_SIZE + POPUP_GAP),
            top     = 100;

        if (typeof Neo.Main?.getWindowData === 'function' && openerWindowId) {
            try {
                let data   = await Neo.Main.getWindowData({windowId: openerWindowId}),
                    baseX  = typeof data?.screenLeft === 'number' ? data.screenLeft : 80,
                    baseY  = typeof data?.screenTop  === 'number' ? data.screenTop  : 100,
                    outerW = data?.outerWidth || 540,
                    slot   = Math.max(0, (spec.slot || 1) - 1);

                left = Math.round(baseX + outerW + POPUP_GAP + slot * (POPUP_SIZE + POPUP_GAP));
                top  = Math.round(baseY + (seq > 2 ? (seq - 2) * 32 : 0))
            } catch { /* fall back to default coordinates */ }
        }

        if (me.openGeneration !== gen || typeof Neo.Main?.windowOpen !== 'function') {
            return null
        }

        let themeParam = theme === 'neo-theme-neo-light' ? 'light' : 'dark',
            url        = `./index.html?desk=${encodeURIComponent(role)}&owner=${encodeURIComponent(openerWindowId)}&theme=${themeParam}`,
            features   = `height=${POPUP_SIZE},left=${left},popup=yes,top=${top},width=${POPUP_SIZE}`,
            opened;

        try {
            opened = await Neo.Main.windowOpen({
                url,
                windowFeatures: features,
                windowId      : openerWindowId,
                windowName    : winName
            })
        } catch {
            return null
        }

        if (!opened) {
            return null
        }

        if (me.openGeneration !== gen) {
            if (typeof Neo.Main?.windowClose === 'function') {
                Neo.Main.windowClose({names: [winName], windowId: openerWindowId})
            }
            return null
        }

        me.spawnedWindowNames.add(winName);
        return winName
    }

    /**
     * @summary Polls live hydrophone RMS / phase telemetry from `DeskRenderer` and notifies active desk windows.
     * @returns {Promise<void>}
     * @protected
     */
    async pollTelemetry() {
        let me      = this,
            carrier = me.getCarrierWindow();

        if (!carrier?.canvas?.renderer || me.windows.size === 0) {
            return
        }

        let telemetry;

        try {
            telemetry = await carrier.canvas.renderer.getDeskTelemetry({windowId: carrier.windowId})
        } catch {
            return
        }

        if (!telemetry) {
            return
        }

        let probeById = new Map((telemetry.probes || []).map(p => [p.id, p]));

        for (let entry of me.windows.values()) {
            let probe = probeById.get(`desk-${entry.windowId}`) || null;

            entry.onTelemetry?.({
                fps        : telemetry.fps || 60,
                probe,
                sameOrigin : me.sameOriginDetected,
                stepCount  : telemetry.stepCount || 0,
                viewRect   : entry.viewRect,
                windowCount: me.windows.size
            })
        }
    }

    /**
     * @summary Registers a mounted desk window, arms `WindowPosition` tracking, and syncs the unified field.
     * @param {Object} data
     * @param {Neo.examples.worker.resonanceTable.DeskCanvas} data.canvas
     * @param {Object} [data.canvasRect]
     * @param {Number} [data.dpr=1]
     * @param {Boolean} [data.isPrimary=false]
     * @param {Function} [data.onTelemetry]
     * @param {String} [data.role='source']
     * @param {String} data.windowId
     */
    async registerWindow({canvas, canvasRect, dpr=1, isPrimary=false, onTelemetry, role='source', windowId}) {
        let me   = this,
            spec = DESK_ROLES[role] || DESK_ROLES.slit,
            win  = WindowManager.get(windowId),
            rect = win?.innerRect
                ? {height: win.innerRect.height, width: win.innerRect.width, x: win.innerRect.x, y: win.innerRect.y}
                : {height: POPUP_SIZE, width: POPUP_SIZE, x: 0, y: 0};

        if (isPrimary) {
            me.ownerWindowId = windowId
        }

        me.windows.set(windowId, {
            canvas,
            canvasId           : canvas?.id || null,
            canvasRect         : canvasRect || null,
            dpr,
            element            : {...spec.element},
            innerRect          : rect,
            isPrimary,
            localX             : Math.round((canvasRect?.width  || rect.width)  * spec.localFx),
            localY             : Math.round((canvasRect?.height || rect.height) * spec.localFy),
            onTelemetry        : onTelemetry || null,
            role,
            userMoved          : false,
            viewRect           : null,
            virtualOffset      : {x: 0, y: 0},
            virtualOffsetManual: false,
            windowId
        });

        try {
            let addon = Neo.main?.addon?.WindowPosition || await Neo.currentWorker?.getAddon?.('WindowPosition', windowId);
            addon?.setConfigs?.({intervalTime: 16, observeMovement: true, observeResize: true, windowId})
        } catch { /* test / non-addon environment */ }

        if (me.telemetryTimer === null) {
            me.telemetryTimer = setInterval(() => me.pollTelemetry(), 125)
        }

        me.sync()
    }

    /**
     * @summary Latches a padded desktop world bounding box and emits continuous non-resetting updates when bounds expand or shift.
     * @param {Object[]} surfaces
     * @returns {{resetWave: Boolean, worldRect: Object}}
     */
    resolveWorldRect(surfaces) {
        let me = this;

        if (!surfaces.length) {
            me.worldRect = null;
            return {resetWave: false, worldRect: {height: 620, width: 1200, x: 0, y: 0}}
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
            let insideX = minX >= cur.x + EDGE_TRIGGER && maxX <= cur.x + cur.width  - EDGE_TRIGGER,
                insideY = minY >= cur.y + EDGE_TRIGGER && maxY <= cur.y + cur.height - EDGE_TRIGGER,
                spanW   = Math.max(760, (maxX - minX) + DESK_MARGIN_X * 2),
                spanH   = Math.max(460, (maxY - minY) + DESK_MARGIN_Y * 2),
                tooBig  = cur.width > spanW * 2.2 || cur.height > spanH * 2.2;

            if (insideX && insideY && !tooBig) {
                return {resetWave: false, worldRect: cur}
            }
        }

        let next = {
            height: Math.max(460, Math.ceil((maxY - minY) + DESK_MARGIN_Y * 2)),
            width : Math.max(760, Math.ceil((maxX - minX) + DESK_MARGIN_X * 2)),
            x     : Math.floor(minX - DESK_MARGIN_X),
            y     : Math.floor(minY - DESK_MARGIN_Y)
        };

        me.worldRect = next;
        return {resetWave: false, worldRect: next}
    }

    /**
     * @summary Records the primary opener viewport so popups can mirror theme changes cleanly.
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
     * @summary Switches a registered desk window's apparatus role (`'source'`, `'slit'`, `'lens'`, `'hydrophone'`).
     * @param {String} windowId
     * @param {String} role
     */
    setWindowRole(windowId, role) {
        let me    = this,
            entry = me.windows.get(windowId),
            spec  = DESK_ROLES[role];

        if (!entry || !spec) {
            return
        }

        entry.role      = role;
        entry.element   = {...spec.element};
        entry.userMoved = false;

        me.sync()
    }

    /**
     * @summary Pushes the unified desktop surfaces, world frame, and transformed apparatus to `DeskRenderer`.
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
     * @summary Unregisters a closing desk window and evicts its surface via a surviving carrier window.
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

        if (carrier?.canvas?.renderer && entry.canvasId) {
            carrier.canvas.renderer.clearGraph({
                canvasId: entry.canvasId,
                windowId: carrier.windowId
            })
        } else if (entry.canvas?.renderer && entry.canvasId) {
            try {
                entry.canvas.renderer.clearGraph({canvasId: entry.canvasId, windowId})
            } catch { /* closing port already disconnected */ }
        }

        if (me.windows.size === 0) {
            me.worldRect = null;
            if (me.telemetryTimer !== null) {
                clearInterval(me.telemetryTimer);
                me.telemetryTimer = null
            }
            return
        }

        me.sync()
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

export default Neo.setupClass(DeskCoordinator);
