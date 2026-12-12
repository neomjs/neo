import Base                     from '../../../src/core/Base.mjs';
import WindowManager            from '../../../src/manager/Window.mjs';
import {DEFAULT_SETTINGS}       from './settings.mjs';
import {PRESETS, matchPresetId} from './presets.mjs';

const
    DESK_MARGIN_X = 120,
    DESK_MARGIN_Y = 140,
    EDGE_TRIGGER  = 36,
    POPUP_GAP     = 36,
    POPUP_SIZES   = {
        intake   : {height: 400, width: 520},
        obstacle : {height: 380, width: 420},
        telemetry: {height: 520, width: 560},
        wake     : {height: 380, width: 420}
    };

const DESK_ROLES = {
    intake: {
        badge     : 'Intake',
        hasCanvas : true,
        isObstacle: true,
        slot      : 0
    },
    obstacle: {
        badge          : 'Obstacle',
        defaultObstacle: {angle: 0, profile: '0012', shape: 'cylinder'},
        hasCanvas      : true,
        isObstacle     : true,
        slot           : 2
    },
    telemetry: {
        badge     : 'Telemetry',
        hasCanvas : false,
        isObstacle: false,
        slot      : 3
    },
    wake: {
        badge     : 'Wake Chamber',
        hasCanvas : true,
        isObstacle: false,
        slot      : 1
    }
};

/**
 * @summary SharedWorker coordinator mapping open Aether Tunnel OS windows into one continuous desktop wind tunnel.
 *
 * Tracks each registered CFD window's live screen-space `innerRect` via `WindowPosition` and `Neo.manager.Window`,
 * combines it with each window's canvas DOM offset, maintains a latched padded desktop world domain over CFD windows
 * (excluding detached telemetry windows), transforms each obstacle window into unified normalized solver coordinates,
 * syncs live aerodynamic settings to `DeskRenderer`, and streams primary force telemetry + per-window wake vorticity
 * metrics back to all participating windows including detached `Telemetry & Polar` popups.
 *
 * @class Neo.examples.worker.aetherTunnel.DeskCoordinator
 * @extends Neo.core.Base
 * @singleton
 */
class DeskCoordinator extends Base {
    /**
     * Canonical per-role metadata for Aether Tunnel Across-the-Desk windows.
     * @member {Object} DESK_ROLES
     * @static
     */
    static DESK_ROLES = DESK_ROLES

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.aetherTunnel.DeskCoordinator'
         * @protected
         */
        className: 'Neo.examples.worker.aetherTunnel.DeskCoordinator',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Canonical per-role metadata for Aether Tunnel Across-the-Desk windows.
     * @member {Object} DESK_ROLES
     */
    DESK_ROLES = DESK_ROLES
    /**
     * @member {Object|null} latestPrimaryTelemetry=null
     * @protected
     */
    latestPrimaryTelemetry = null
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
     * @member {Object[]} recordedRuns=[]
     * @protected
     */
    recordedRuns = []
    /**
     * @member {Boolean} sameOriginDetected=false
     * @protected
     */
    sameOriginDetected = false
    /**
     * @member {Object} settings
     * @protected
     */
    settings = {...DEFAULT_SETTINGS}
    /**
     * @member {Number} settingsRevision=0
     * @protected
     */
    settingsRevision = 0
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
     * @summary Injects a user airflow stir at local canvas coordinates of `windowId`.
     * @param {Object} data
     * @param {Number} [data.dx=0]
     * @param {Number} [data.dy=0]
     * @param {Number} data.localX
     * @param {Number} data.localY
     * @param {String} data.windowId
     */
    addStirAt({dx=0, dy=0, localX, localY, windowId}) {
        let me      = this,
            entry   = me.windows.get(windowId),
            carrier = me.getCarrierWindow();

        if (!entry || !carrier?.canvas?.renderer || !me.worldRect) {
            return
        }

        let vr = entry.viewRect || me.computeViewRect(entry),
            wr = me.worldRect,
            nx = Math.max(0.01, Math.min(0.99, (vr.x + localX - wr.x) / Math.max(1, wr.width))),
            ny = Math.max(0.01, Math.min(0.99, 1 - (vr.y + localY - wr.y) / Math.max(1, wr.height)));

        carrier.canvas.renderer.addSplat({
            dx,
            dy,
            windowId: carrier.windowId,
            x       : nx,
            y       : ny
        })
    }

    /**
     * @summary Builds the canonical `{obstacles, settings, settingsRevision, surfaces, worldRect}` payload for `DeskRenderer`.
     * @returns {Object}
     */
    buildDeskState() {
        let me         = this,
            surfaces   = [],
            cfdEntries = [];

        me.detectSameOrigin();

        for (let entry of me.windows.values()) {
            let spec = DESK_ROLES[entry.role] || DESK_ROLES.wake;

            if (!spec.hasCanvas) {
                continue
            }

            let viewRect = me.computeViewRect(entry);

            entry.viewRect = viewRect;
            cfdEntries.push(entry);

            surfaces.push({
                canvasId: entry.canvasId,
                dpr     : entry.dpr || 1,
                role    : entry.role,
                viewRect,
                windowId: entry.windowId
            })
        }

        let worldRect = me.resolveWorldRect(surfaces),
            ww        = Math.max(1, worldRect.width),
            wh        = Math.max(1, worldRect.height),
            intakeObs = [],
            extraObs  = [];

        for (let entry of cfdEntries) {
            let spec = DESK_ROLES[entry.role] || DESK_ROLES.wake;

            if (!spec.isObstacle) {
                continue
            }

            let vr  = entry.viewRect,
                ux0 = (vr.x - worldRect.x) / ww,
                uw  = vr.width / ww,
                uh  = vr.height / wh,
                uy0 = 1 - ((vr.y + vr.height) - worldRect.y) / wh;

            if (entry.role === 'intake') {
                let shape   = me.settings.obstacle || 'airfoil',
                    localCx = shape === 'cylinder' ? 0.28 : shape === 'venturi' ? 0.46 : 0.38;

                intakeObs.push({
                    angle  : me.settings.angle,
                    chord  : 0.36 * uw,
                    cx     : ux0 + localCx * uw,
                    cy     : uy0 + 0.5 * uh,
                    halfY  : 0.5 * uh,
                    profile: me.settings.profile || '2412',
                    radius : 0.07 * uh,
                    shape,
                    spanX  : 0.17 * uw
                })
            } else {
                let obs = entry.obstacle || DESK_ROLES.obstacle.defaultObstacle;

                extraObs.push({
                    angle  : obs.angle ?? 0,
                    chord  : 0.42 * uw,
                    cx     : ux0 + 0.5 * uw,
                    cy     : uy0 + 0.5 * uh,
                    profile: obs.profile || '0012',
                    radius : 0.10 * uh,
                    shape  : obs.shape || 'cylinder'
                })
            }
        }

        return {
            obstacles       : [...intakeObs, ...extraObs],
            settings        : {...me.settings},
            settingsRevision: me.settingsRevision,
            surfaces,
            worldRect
        }
    }

    /**
     * @summary Formats a descriptive label for a recorded desk run snapshot.
     * @param {Object} obsSettings
     * @returns {String}
     * @protected
     */
    buildRunLabel(obsSettings) {
        let presetId = matchPresetId(obsSettings);

        if (presetId) {
            return PRESETS[presetId].label
        }

        if (obsSettings.obstacle === 'airfoil') {
            return `NACA ${obsSettings.profile} ${obsSettings.angle}°`
        }

        if (obsSettings.obstacle === 'cylinder') {
            return `Cylinder ${Math.round(obsSettings.wind * 100)}%`
        }

        return `Venturi ${Math.round(obsSettings.wind * 100)}%`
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
        let fallback = POPUP_SIZES[entry.role] || POPUP_SIZES.wake,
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
     * @summary Detects Wayland / headless same-origin reporting across CFD windows, staggers horizontal auto-offsets, and clears them once real origins diverge.
     * @protected
     */
    detectSameOrigin() {
        let me               = this,
            entries          = Array.from(me.windows.values()).filter(e => (DESK_ROLES[e.role] || DESK_ROLES.wake).hasCanvas),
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

        let slotIndex = 0,
            baseW     = entries[0].innerRect?.width || POPUP_SIZES.intake.width;

        for (let entry of entries) {
            if (!entry.virtualOffsetManual && entry.windowId !== me.ownerWindowId) {
                slotIndex++;
                if (entry.virtualOffset.x === 0 && entry.virtualOffset.y === 0) {
                    entry.virtualOffset = {
                        x: baseW + POPUP_GAP + (slotIndex - 1) * (POPUP_SIZES.wake.width + POPUP_GAP),
                        y: 0
                    }
                }
            }
        }
    }

    /**
     * @summary Returns a surviving registered CFD window whose `DeskCanvas` renderer port is still open.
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
     * @summary Returns the canonical role specification (`badge`, `hasCanvas`, `isObstacle`, `slot`).
     * @param {String} role
     * @returns {Object}
     */
    getRoleSpec(role) {
        return DESK_ROLES[role] || DESK_ROLES.wake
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
     * @summary Updates a secondary obstacle window's shape (`'cylinder'` | `'airfoil'`) or tilt angle and syncs `DeskRenderer`.
     * @param {Object} data
     * @param {Number} [data.angleDelta]
     * @param {String} [data.shape]
     * @param {String} data.windowId
     */
    mutateSecondaryObstacle({angleDelta, shape, windowId}) {
        let me    = this,
            entry = me.windows.get(windowId);

        if (!entry || entry.role !== 'obstacle') {
            return
        }

        let next = {...(entry.obstacle || DESK_ROLES.obstacle.defaultObstacle)};

        if (shape === 'cylinder' || shape === 'airfoil') {
            next.shape = shape
        }

        if (typeof angleDelta === 'number') {
            next.angle = Math.max(-28, Math.min(28, (next.angle || 0) + angleDelta))
        }

        entry.obstacle = next;
        me.sync()
    }

    /**
     * @summary Adjusts a CFD window's manual virtual offset (used on Wayland / single-origin environments).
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

        if ((DESK_ROLES[entry.role] || DESK_ROLES.wake).hasCanvas) {
            me.sync()
        }
    }

    /**
     * @summary Spawns a new Aether Tunnel Across-the-Desk OS popup window sharing the same workers.
     * @param {Object} data
     * @param {String} data.openerWindowId
     * @param {String} [data.role='wake']
     * @param {String} [data.theme='neo-theme-neo-dark']
     * @returns {Promise<String|null>}
     */
    async openDeskWindow({openerWindowId, role='wake', theme='neo-theme-neo-dark'}) {
        let me      = this,
            gen     = me.openGeneration,
            spec    = DESK_ROLES[role] || DESK_ROLES.wake,
            size    = POPUP_SIZES[role] || POPUP_SIZES.wake,
            seq     = ++me.nextPopupSeq,
            winName = `aether-desk-${role}-${seq}`,
            left    = 80 + spec.slot * (size.width + POPUP_GAP),
            top     = 100;

        if (typeof Neo.Main?.getWindowData === 'function' && openerWindowId) {
            try {
                let data   = await Neo.Main.getWindowData({windowId: openerWindowId}),
                    baseX  = typeof data?.screenLeft === 'number' ? data.screenLeft : 80,
                    baseY  = typeof data?.screenTop  === 'number' ? data.screenTop  : 100,
                    outerW = data?.outerWidth  || 540,
                    outerH = data?.outerHeight || 420;

                if (role === 'telemetry') {
                    left = Math.round(baseX);
                    top  = Math.round(baseY + outerH + 24)
                } else {
                    let slot = Math.max(0, (spec.slot || 1) - 1);

                    left = Math.round(baseX + outerW + POPUP_GAP + slot * (POPUP_SIZES.wake.width + POPUP_GAP));
                    top  = Math.round(baseY)
                }
            } catch { /* fall back to default coordinates */ }
        }

        if (me.openGeneration !== gen || typeof Neo.Main?.windowOpen !== 'function') {
            return null
        }

        let themeParam = theme === 'neo-theme-neo-light' ? 'neo-theme-neo-light' : 'neo-theme-neo-dark',
            url        = `./index.html?desk=${encodeURIComponent(role)}&owner=${encodeURIComponent(openerWindowId)}&theme=${encodeURIComponent(themeParam)}`,
            features   = `height=${size.height},left=${left},popup=yes,top=${top},width=${size.width}`,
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
     * @summary Polls unified aerodynamic & per-window wake telemetry from `DeskRenderer` and fans it out to every open desk window.
     * @returns {Promise<void>}
     * @protected
     */
    async pollTelemetry() {
        let me      = this,
            carrier = me.getCarrierWindow();

        if (!carrier?.canvas?.renderer || me.windows.size === 0) {
            return
        }

        let packet;

        try {
            packet = await carrier.canvas.renderer.getDeskTelemetry({windowId: carrier.windowId})
        } catch {
            return
        }

        if (!packet) {
            return
        }

        if (packet.primaryTelemetry && packet.primaryTelemetry.settingsRevision === me.settingsRevision) {
            me.latestPrimaryTelemetry = packet.primaryTelemetry
        }

        let primary = packet.primaryTelemetry?.settingsRevision === me.settingsRevision
            ? packet.primaryTelemetry
            : me.latestPrimaryTelemetry?.settingsRevision === me.settingsRevision
                ? me.latestPrimaryTelemetry
                : null;

        for (let entry of me.windows.values()) {
            entry.onTelemetry?.({
                fallback        : Boolean(packet.fallback),
                fps             : packet.fps || 60,
                primaryTelemetry: primary,
                recordedRuns    : me.recordedRuns,
                sameOrigin      : me.sameOriginDetected,
                settings        : {...me.settings},
                settingsRevision: me.settingsRevision,
                steps           : packet.steps || 0,
                viewRect        : entry.viewRect,
                wakeMetrics     : packet.windowMetrics?.[entry.windowId] || null,
                windowCount     : me.windows.size
            })
        }
    }

    /**
     * @summary Records the current solver-backed primary observation into shared desk runs and the bench comparison grid.
     * @returns {Object|null}
     */
    recordCurrentRun() {
        let me  = this,
            obs = me.latestPrimaryTelemetry;

        if (!obs?.available || obs.settingsRevision !== me.settingsRevision) {
            return null
        }

        let obsSettings = obs.settings || me.settings,
            snapshot    = {
                angle    : obsSettings.angle,
                cd       : obs.cd,
                cl       : obs.cl,
                label    : me.buildRunLabel(obsSettings),
                ldRatio  : obs.ldRatio,
                mode     : obsSettings.mode,
                obstacle : obsSettings.obstacle,
                profile  : obsSettings.profile,
                reynolds : obs.reynolds,
                stall    : obs.stall,
                strouhal : obs.strouhal,
                viscosity: obsSettings.viscosity,
                vorticity: obsSettings.vorticity,
                wind     : obsSettings.wind
            };

        me.recordedRuns.push(snapshot);

        let benchGrid = me.ownerViewport && !me.ownerViewport.isDestroyed
            ? me.ownerViewport.getReference('telemetry-grid')
            : null;

        benchGrid?.store?.recordSnapshot?.(snapshot);

        for (let entry of me.windows.values()) {
            entry.onRunRecorded?.(snapshot)
        }

        return snapshot
    }

    /**
     * @summary Registers a mounted desk window (CFD canvas or detached telemetry), arms `WindowPosition` tracking, and syncs the unified field.
     * @param {Object} data
     * @param {Neo.examples.worker.aetherTunnel.DeskCanvas|null} [data.canvas=null]
     * @param {Object}   [data.canvasRect]
     * @param {Number}   [data.dpr=1]
     * @param {Boolean}  [data.isPrimary=false]
     * @param {Function} [data.onRunRecorded]
     * @param {Function} [data.onTelemetry]
     * @param {String}   [data.role='intake']
     * @param {String}   data.windowId
     */
    async registerWindow({canvas=null, canvasRect, dpr=1, isPrimary=false, onRunRecorded, onTelemetry, role='intake', windowId}) {
        let me       = this,
            spec     = DESK_ROLES[role] || DESK_ROLES.wake,
            fallback = POPUP_SIZES[role] || POPUP_SIZES.wake,
            win      = WindowManager.get(windowId),
            rect     = win?.innerRect
                ? {height: win.innerRect.height, width: win.innerRect.width, x: win.innerRect.x, y: win.innerRect.y}
                : {height: fallback.height, width: fallback.width, x: 0, y: 0};

        if (isPrimary) {
            me.ownerWindowId = windowId
        }

        me.windows.set(windowId, {
            canvas,
            canvasId           : canvas?.id || null,
            canvasRect         : canvasRect || null,
            dpr,
            innerRect          : rect,
            isPrimary,
            obstacle           : spec.defaultObstacle ? {...spec.defaultObstacle} : null,
            onRunRecorded      : onRunRecorded || null,
            onTelemetry        : onTelemetry || null,
            role,
            viewRect           : null,
            virtualOffset      : {x: 0, y: 0},
            virtualOffsetManual: false,
            windowId
        });

        if (spec.hasCanvas) {
            try {
                let addon = Neo.main?.addon?.WindowPosition || await Neo.currentWorker?.getAddon?.('WindowPosition', windowId);
                addon?.setConfigs?.({intervalTime: 16, observeMovement: true, observeResize: true, windowId})
            } catch { /* test / non-addon environment */ }
        }

        if (me.telemetryTimer === null && me.getCarrierWindow()) {
            me.telemetryTimer = setInterval(() => me.pollTelemetry(), 125)
        }

        if (spec.hasCanvas) {
            me.sync()
        } else if (me.latestPrimaryTelemetry) {
            onTelemetry?.({
                fallback        : false,
                fps             : 60,
                primaryTelemetry: me.latestPrimaryTelemetry,
                recordedRuns    : me.recordedRuns,
                sameOrigin      : me.sameOriginDetected,
                settings        : {...me.settings},
                settingsRevision: me.settingsRevision,
                steps           : 0,
                viewRect        : null,
                wakeMetrics     : null,
                windowCount     : me.windows.size
            })
        }
    }

    /**
     * @summary Clears flow fields across the unified desktop wind tunnel.
     */
    resetFlow() {
        let me      = this,
            carrier = me.getCarrierWindow();

        me.settingsRevision++;
        me.latestPrimaryTelemetry = null;

        if (carrier?.canvas?.renderer) {
            carrier.canvas.renderer.resetFlow({windowId: carrier.windowId});
            me.sync()
        }
    }

    /**
     * @summary Latches a padded desktop world bounding box over active CFD windows only (excluding detached telemetry windows).
     * @param {Object[]} surfaces
     * @returns {{height: Number, width: Number, x: Number, y: Number}}
     */
    resolveWorldRect(surfaces) {
        let me = this;

        if (!surfaces.length) {
            me.worldRect = null;
            return {height: 520, width: 1200, x: 0, y: 0}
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
                spanW   = Math.max(780, (maxX - minX) + DESK_MARGIN_X * 2),
                spanH   = Math.max(460, (maxY - minY) + DESK_MARGIN_Y * 2),
                tooBig  = cur.width > spanW * 1.6 || cur.height > spanH * 1.6;

            if (insideX && insideY && !tooBig) {
                return cur
            }
        }

        let next = {
            height: Math.max(460, Math.ceil((maxY - minY) + DESK_MARGIN_Y * 2)),
            width : Math.max(780, Math.ceil((maxX - minX) + DESK_MARGIN_X * 2)),
            x     : Math.floor(minX - DESK_MARGIN_X),
            y     : Math.floor(minY - DESK_MARGIN_Y)
        };

        me.worldRect = next;
        return next
    }

    /**
     * @summary Records the primary opener viewport so spawned popups can observe its live theme config.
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
     * @summary Pushes the unified desktop surfaces, world frame, settings, and transformed obstacles to `DeskRenderer`.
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
     * @summary Initializes shared desk aerodynamic settings and recorded runs from the single-window studio bench.
     * @param {Object}   benchSettings
     * @param {Object[]} [existingRuns=[]]
     */
    syncFromBench(benchSettings, existingRuns=[]) {
        let me = this;

        me.set({
            latestPrimaryTelemetry: null,
            recordedRuns          : existingRuns.map(run => ({...run})),
            settings              : {...DEFAULT_SETTINGS, ...benchSettings},
            settingsRevision      : me.settingsRevision + 1
        })
    }

    /**
     * @summary Unregisters a closing desk window, evicts its CFD surface if present, and stops polling once no CFD windows remain.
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

        if (!carrier) {
            me.worldRect = null;
            if (me.telemetryTimer !== null) {
                clearInterval(me.telemetryTimer);
                me.telemetryTimer = null
            }
            return
        }

        if ((DESK_ROLES[entry.role] || DESK_ROLES.wake).hasCanvas) {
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

    /**
     * @summary Applies a live aerodynamic settings patch (e.g. Angle of Attack tilt) and updates both the CFD field and all desk HUDs immediately.
     * @param {Object} patch
     */
    updateSettings(patch={}) {
        let me = this;

        me.set({
            latestPrimaryTelemetry: null,
            settings              : {...me.settings, ...patch},
            settingsRevision      : me.settingsRevision + 1
        });
        me.sync()
    }
}

export default Neo.setupClass(DeskCoordinator);
