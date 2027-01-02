import ComponentController from '../../../src/controller/Component.mjs';
import TranslationSurface  from './TranslationSurface.mjs';

/**
 * @summary Controller for the Polygonal Billiards ↔ Flat Translation Surface viewport, coordinating
 * preset switching, Veech periodic vs. ergodic slope snapping, overlay toggles, and live telemetry updates.
 *
 * @class Neo.examples.component.billiardSurface.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.billiardSurface.ViewportController'
         * @protected
         */
        className: 'Neo.examples.component.billiardSurface.ViewportController'
    }

    /**
     * @summary Formats a CanvasWorker telemetry snapshot into a concise mathematical status line.
     * @param {Object} data Telemetry payload from {@link Neo.examples.component.billiardSurface.Renderer#getTelemetry}.
     * @returns {String}
     * @protected
     */
    formatTelemetry(data) {
        let orbitText = data.periodic
                ? `CLOSED LOOP (${data.periodBounces} bounces)`
                : data.hitCorner
                    ? `SADDLE CONNECTION (${data.bounces} bounces)`
                    : `${data.bounces} bounces`,
            flowText  = `SL(2,ℝ) t=${data.stretch.toFixed(2)} s=${data.shear.toFixed(2)} det=${data.det.toFixed(2)}`,
            unifText  = `coverage ${data.coveredPct}% · L² unif ${data.l2Error.toFixed(2)}`,
            hoverText = data.hoverPlate
                ? ` · hover ${data.hoverPlate === 'billiard' ? 'P (aim)' : 'M (SL(2,ℝ))'}`
                : '';

        return `${data.presetLabel} · g=${data.genus} · ${data.slopeLabel} · ${orbitText} · ${unifText} · ${flowText}${hoverText}`
    }

    /**
     * @summary Snaps launch angle to the preset's irrational ergodic direction.
     */
    async onErgodicClick() {
        await this.getReference('canvas').snapSlope('ergodic')
    }

    /**
     * @summary Snaps launch angle to the preset's exact Veech periodic cylinder direction.
     */
    async onPeriodicClick() {
        await this.getReference('canvas').snapSlope('periodic')
    }

    /**
     * @summary Switches the active rational billiard / translation surface preset.
     * @param {Object} data
     * @param {String} data.value
     */
    onPresetChange({value}) {
        if (!value) {
            return
        }

        let preset = TranslationSurface.getPreset(value);

        this.getStateProvider().setData({
            preset       : preset.id,
            presetSummary: preset.summary
        })
    }

    /**
     * @summary Smoothly resets the `SL(2, R)` Teichmüller deformation back to identity.
     */
    async onResetFlowClick() {
        await this.getReference('canvas').resetFlow()
    }

    /**
     * @summary Updates the `StateProvider` telemetry text whenever the CanvasWorker emits a snapshot.
     * @param {Object} data
     * @param {Object} data.telemetry
     */
    onTelemetry({telemetry}) {
        this.getStateProvider().setData('telemetryText', this.formatTelemetry(telemetry))
    }

    /**
     * @summary Toggles the empirical equidistribution cell-density heatmap on `P`.
     */
    onToggleHeatmap() {
        let sp = this.getStateProvider();
        sp.setData('showHeatmap', !sp.getData('showHeatmap'))
    }

    /**
     * @summary Toggles color-coded glued opposite edge portals on `M`.
     */
    onTogglePortals() {
        let sp = this.getStateProvider();
        sp.setData('showPortals', !sp.getData('showPortals'))
    }

    /**
     * @summary Toggles internal reflection-sheet fold seams on `M`.
     */
    onToggleUnfoldingGrid() {
        let sp = this.getStateProvider();
        sp.setData('showUnfoldingGrid', !sp.getData('showUnfoldingGrid'))
    }
}

export default Neo.setupClass(ViewportController);
