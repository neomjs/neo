import Desk           from '../../../src/app/Desk.mjs';
import {isDescriptor} from '../../../src/core/ConfigSymbols.mjs';

const DESK_ROLES = {
    hydrophone: {
        badge    : 'Hydrophone',
        element  : {angle: 0, channel: 'A', kind: 'probe', label: 'Desk Hydrophone', radius: 18},
        hasCanvas: true,
        height   : 360,
        localFx  : 0.48,
        localFy  : 0.50,
        slot     : 2,
        width    : 360
    },
    lens: {
        badge    : 'Lens',
        element  : {angle: 0, height: 250, kind: 'lens', label: 'Refractive Lens', refractiveIndex: 1.85, width: 92},
        hasCanvas: true,
        height   : 360,
        localFx  : 0.50,
        localFy  : 0.50,
        slot     : 1,
        width    : 360
    },
    slit: {
        badge    : 'Slit Barrier',
        element  : {angle: 0, kind: 'baffle', label: 'Double-Slit Barrier', length: 300, slitCount: 2, slitGap: 92, slitWidth: 44, thickness: 16},
        hasCanvas: true,
        height   : 360,
        localFx  : 0.50,
        localFy  : 0.50,
        slot     : 1,
        width    : 360
    },
    source: {
        badge    : 'Source',
        element  : {amplitude: 1.9, angle: 0, frequency: 0.34, kind: 'emitter', label: 'Desk Wave Source', phase: 0, radius: 20},
        hasCanvas: true,
        height   : 360,
        localFx  : 0.52,
        localFy  : 0.50,
        slot     : 0,
        width    : 360
    }
};

/**
 * @summary SharedWorker coordinator mapping open Resonance Table OS windows into one continuous wave tank.
 *
 * Extends {@link Neo.app.Desk} with wave-tank apparatus roles (`source`, `slit`,
 * `lens`, `hydrophone`), impulse injection, continuous non-resetting world bounds updates, and hydrophone
 * RMS / phase telemetry distribution.
 *
 * @class Neo.examples.worker.resonanceTable.DeskCoordinator
 * @extends Neo.app.Desk
 * @singleton
 */
class DeskCoordinator extends Desk {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.resonanceTable.DeskCoordinator'
         * @protected
         */
        className: 'Neo.examples.worker.resonanceTable.DeskCoordinator',
        /**
         * @member {String} defaultRole='slit'
         * @protected
         */
        defaultRole: 'slit',
        /**
         * @member {Object} defaultWorldRect={height:620,width:1200,x:0,y:0}
         * @protected
         */
        defaultWorldRect: {height: 620, width: 1200, x: 0, y: 0},
        /**
         * @member {Number} deskMarginX=180
         * @protected
         */
        deskMarginX: 180,
        /**
         * @member {Number} deskMarginY=160
         * @protected
         */
        deskMarginY: 160,
        /**
         * @member {Number} edgeTrigger=50
         * @protected
         */
        edgeTrigger: 50,
        /**
         * @member {Number} minWorldWidth=760
         * @protected
         */
        minWorldWidth: 760,
        /**
         * @member {Number} popupGap=34
         * @protected
         */
        popupGap: 34,
        /**
         * @member {String} popupNamePrefix='resonance-desk'
         * @protected
         */
        popupNamePrefix: 'resonance-desk',
        /**
         * Per-role apparatus defaults and HUD badges.
         * @member {Object} roles={[isDescriptor]: true, merge: 'deep', value: DESK_ROLES}
         */
        roles: {[isDescriptor]: true, merge: 'deep', value: DESK_ROLES},
        /**
         * @member {Number} shrinkFactor=2.2
         * @protected
         */
        shrinkFactor: 2.2,
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true,
        /**
         * @member {Number} telemetryIntervalMs=125
         * @protected
         */
        telemetryIntervalMs: 125
    }

    /**
     * @member {Number} damping=0.0014
     */
    damping = 0.0014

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
     * @summary Builds the canonical `{damping, elements, resetWave, surfaces, worldRect}` payload for `DeskRenderer`.
     * @returns {Object}
     */
    buildDeskState() {
        let me       = this,
            elements = [],
            surfaces = [];

        me.detectSameOrigin();

        for (let entry of me.windows.getRange()) {
            let spec     = me.getRoleSpec(entry.role),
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
     * @summary Computes staggered Resonance Table popup coordinates to the right of the opener window.
     * @param {Object} data
     * @returns {{left: Number, top: Number}}
     * @protected
     */
    computePopupCoords({baseX, baseY, outerW, seq, spec}) {
        let me   = this,
            slot = Math.max(0, (spec?.slot || 1) - 1);

        return {
            left: Math.round(baseX + outerW + me.popupGap + slot * (me.getPopupSize('slit').width + me.popupGap)),
            top : Math.round(baseY + (seq > 2 ? (seq - 2) * 32 : 0))
        }
    }

    /**
     * @summary Extends base window entry metadata with the window's local apparatus element and position.
     * @param {Object} data
     * @returns {Object}
     * @protected
     */
    createWindowEntry(data) {
        let entry = super.createWindowEntry(data),
            spec  = data.spec || this.roles.slit,
            rect  = data.innerRect;

        entry.element   = {...spec.element};
        entry.localX    = Math.round((data.canvasRect?.width  || rect.width)  * spec.localFx);
        entry.localY    = Math.round((data.canvasRect?.height || rect.height) * spec.localFy);
        entry.userMoved = false;

        return entry
    }

    /**
     * @summary Formats the `theme` URL query parameter expected by Resonance Table (`'light'` | `'dark'`).
     * @param {String} theme
     * @returns {String}
     * @protected
     */
    formatThemeParam(theme) {
        return theme === 'neo-theme-neo-light' || theme === 'light' ? 'light' : 'dark'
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
     * @summary Polls live hydrophone RMS / phase telemetry from `DeskRenderer` and notifies active desk windows.
     * @returns {Promise<void>}
     * @protected
     */
    async pollTelemetry() {
        let me      = this,
            carrier = me.getCarrierWindow();

        if (!carrier?.canvas?.renderer || me.windows.count === 0) {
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

        for (let entry of me.windows.getRange()) {
            let probe = probeById.get(`desk-${entry.windowId}`) || null;

            entry.onTelemetry?.({
                fps        : Number.isFinite(telemetry.fps) ? telemetry.fps : 0,
                probe,
                sameOrigin : me.sameOriginDetected,
                stepCount  : telemetry.stepCount || 0,
                viewRect   : entry.viewRect,
                windowCount: me.windows.count
            })
        }
    }

    /**
     * @summary Latches a padded desktop world bounding box and emits continuous non-resetting updates when bounds expand or shift.
     * @param {Object[]} surfaces
     * @returns {{resetWave: Boolean, worldRect: Object}}
     */
    resolveWorldRect(surfaces) {
        return {
            resetWave: false,
            worldRect: this.resolveLatchedWorldRect(surfaces)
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
            spec  = this.roles[role];

        if (!entry || !spec) {
            return
        }

        entry.role      = role;
        entry.element   = {...spec.element};
        entry.userMoved = false;

        me.sync()
    }
}

export default Neo.setupClass(DeskCoordinator);
