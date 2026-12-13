import DeskCoordinatorBase      from '../DeskCoordinatorBase.mjs';
import {DEFAULT_SETTINGS}       from './settings.mjs';
import {PRESETS, matchPresetId} from './presets.mjs';

const POPUP_SIZES = {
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
 * Extends {@link Neo.examples.worker.DeskCoordinatorBase} with CFD obstacle placement, detached Telemetry & Polar
 * window exclusion from the latched fluid domain, aerodynamic settings synchronization, live run recording, and
 * primary + per-window wake telemetry fan-out.
 *
 * @class Neo.examples.worker.aetherTunnel.DeskCoordinator
 * @extends Neo.examples.worker.DeskCoordinatorBase
 * @singleton
 */
class DeskCoordinator extends DeskCoordinatorBase {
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
         * @member {String} defaultRole='wake'
         * @protected
         */
        defaultRole: 'wake',
        /**
         * @member {Number} defaultSameOriginBaseWidth=520
         * @protected
         */
        defaultSameOriginBaseWidth: 520,
        /**
         * @member {String} popupNamePrefix='aether-desk'
         * @protected
         */
        popupNamePrefix: 'aether-desk',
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
     * @member {Object[]} recordedRuns=[]
     * @protected
     */
    recordedRuns = []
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
            if (!me.hasCanvasForEntry(entry)) {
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
            let spec = me.getRoleSpec(entry.role);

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
     * @summary Places `wake`/`obstacle` popups centered on Window 1's airfoil centerline and offsets repeated roles; places `telemetry` below Window 1.
     * @param {Object} data
     * @returns {{left: Number, top: Number}}
     * @protected
     */
    computePopupCoords({baseX, baseY, outerH, outerW, repeatIndex, role, size, spec}) {
        let me     = this,
            offset = repeatIndex * me.repeatPopupOffset;

        if (role === 'telemetry') {
            return {
                left: Math.round(baseX + offset),
                top : Math.max(0, Math.round(baseY + outerH + 24 + offset))
            }
        }

        let slot = Math.max(0, (spec?.slot || 1) - 1);

        return {
            left: Math.round(baseX + outerW + me.popupGap + slot * (POPUP_SIZES.wake.width + me.popupGap) + offset),
            top : Math.max(0, Math.round(baseY + (outerH - size.height) * 0.5 + offset))
        }
    }

    /**
     * @summary Extends base window entry metadata with Aether Tunnel obstacle and telemetry callbacks.
     * @param {Object} data
     * @returns {Object}
     * @protected
     */
    createWindowEntry(data) {
        let entry = super.createWindowEntry(data);

        entry.obstacle      = data.spec?.defaultObstacle ? {...data.spec.defaultObstacle} : null;
        entry.onRunRecorded = data.onRunRecorded || null;
        entry.polarCanvas   = data.polarCanvas || null;
        entry.polarCanvasId = data.polarCanvas?.getCanvasId?.() || data.polarCanvas?.id || null;

        return entry
    }

    /**
     * @summary Returns default popup `{height, width}` dimensions for an Aether Tunnel role.
     * @param {String} role
     * @returns {{height: Number, width: Number}}
     * @protected
     */
    getPopupSize(role) {
        return POPUP_SIZES[role] || POPUP_SIZES.wake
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
     * @summary Syncs canvas windows or pushes the latest primary telemetry to newly registered detached Telemetry windows.
     * @param {Object} entry
     * @param {Object} data
     * @protected
     */
    onWindowRegistered(entry, data) {
        let me = this;

        if (me.hasCanvasForEntry(entry)) {
            me.sync()
        } else if (me.latestPrimaryTelemetry) {
            data.onTelemetry?.({
                fallback        : false,
                fps             : 0,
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
     * @summary Evicts a departing Telemetry popup's polar canvas surface from `PolarRenderer` via a surviving port.
     * @param {Object} entry
     * @protected
     */
    onWindowUnregistered(entry) {
        if (entry.role !== 'telemetry') {
            return
        }

        let me         = this,
            ownerView  = me.getOwnerViewport(),
            benchPolar = ownerView && !ownerView.isDestroyed ? ownerView.getReference('polar') : null,
            payload    = entry.polarCanvasId
                ? {canvasId: entry.polarCanvasId, targetWindowId: entry.windowId}
                : {targetWindowId: entry.windowId};

        if (benchPolar?.renderer) {
            benchPolar.renderer.clearGraph({...payload, windowId: benchPolar.windowId});
            return
        }

        for (let other of me.windows.values()) {
            if (other.polarCanvas?.renderer) {
                other.polarCanvas.renderer.clearGraph({...payload, windowId: other.windowId});
                return
            }
        }

        if (entry.polarCanvas?.renderer) {
            try {
                entry.polarCanvas.renderer.clearGraph({...payload, windowId: entry.windowId})
            } catch { /* closing port already disconnected */ }
        }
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
                fps             : Number.isFinite(packet.fps) ? packet.fps : 0,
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
        return this.resolveLatchedWorldRect(surfaces)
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
