import ComponentController from '../../../src/controller/Component.mjs';
import HyperbolicAtlas     from './HyperbolicAtlas.mjs';

/**
 * @summary Controller for the dual Poincaré–Klein hyperbolic atlas viewport, mediating toolbar actions,
 * overlay toggles, and CanvasWorker telemetry updates through the viewport's `StateProvider`.
 *
 * @class Neo.examples.component.poincareDisk.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.poincareDisk.ViewportController'
         * @protected
         */
        className: 'Neo.examples.component.poincareDisk.ViewportController'
    }

    /**
     * @summary Formats a CanvasWorker telemetry snapshot into a concise mathematical readout line.
     * @param {Object} data Telemetry payload from {@link Neo.examples.component.poincareDisk.Renderer#getTelemetry}.
     * @returns {String}
     * @protected
     */
    formatTelemetry(data) {
        let routeText = data.d1 === null
                ? 'S -> T disconnected'
                : data.d2 === null
                    ? `P1 = ${data.d1} hops · P2 = NONE (cut-bridge · stretch = ∞)`
                    : `P1 = ${data.d1} hops · P2 = ${data.d2} hops · stretch = ${data.stretch.toFixed(2)}×`,
            cutText   = data.blockedCount > 0 ? ` · ${data.blockedCount} cut` : '',
            ricText   = `Ric_B mean ${data.meanRic.toFixed(3)} · min ${data.minRic.toFixed(3)}`,
            hoverText = data.hoverTile >= 0 && Number.isFinite(data.hoverDist)
                ? ` · hover #${data.hoverTile} (d_H ${data.hoverDist.toFixed(2)}${Number.isFinite(data.hoverRic) ? `, Ric_B ${data.hoverRic.toFixed(3)}` : ''})`
                : '';

        return `${data.presetLabel} (${data.tileCount} tiles, ${data.edgeCount} dual edges${cutText}) · ${routeText} · ${ricText}${hoverText}`
    }

    /**
     * @summary Updates pointer interaction mode from the segmented mode control.
     * @param {Object} data
     * @param {String} data.value
     */
    onInteractionModeChange({value}) {
        if (value) {
            this.getStateProvider().setData('interactionMode', value)
        }
    }

    /**
     * @summary Smoothly recenters the hyperbolic plane to the identity isometry.
     */
    async onRecenterClick() {
        await this.getReference('canvas').recenter()
    }

    /**
     * @summary Clears all cut obstacle tiles and restores the regular tessellation.
     */
    async onResetObstaclesClick() {
        await this.getReference('canvas').resetObstacles()
    }

    /**
     * @summary Updates the `StateProvider` telemetry readout whenever the CanvasWorker emits a fresh snapshot.
     * @param {Object} data
     * @param {Object} data.telemetry
     */
    onTelemetry({telemetry}) {
        let me = this,
            sp = me.getStateProvider();

        sp.setData({
            blockedCount : telemetry.blockedCount,
            telemetryText: me.formatTelemetry(telemetry)
        })
    }

    /**
     * @summary Switches the active `{p, q}` Coxeter tiling preset.
     * @param {Object} data
     * @param {String} data.value
     */
    onTilingChange({value}) {
        if (!value) {
            return
        }

        let preset = HyperbolicAtlas.getPreset(value);

        this.getStateProvider().setData({
            presetSummary: preset.summary,
            tiling       : preset.id
        })
    }

    /**
     * @summary Toggles Balanced Forman curvature tile shading.
     */
    onToggleCurvature() {
        let sp = this.getStateProvider();
        sp.setData('showCurvature', !sp.getData('showCurvature'))
    }

    /**
     * @summary Toggles the dual graph skeleton overlay.
     */
    onToggleDualGraph() {
        let sp = this.getStateProvider();
        sp.setData('showDualGraph', !sp.getData('showDualGraph'))
    }

    /**
     * @summary Toggles the vertex-disjoint geodesic pair (`P1`, `P2`) overlay.
     */
    onToggleGeodesics() {
        let sp = this.getStateProvider();
        sp.setData('showGeodesics', !sp.getData('showGeodesics'))
    }
}

export default Neo.setupClass(ViewportController);
