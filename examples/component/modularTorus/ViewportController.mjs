import ComponentController from '../../../src/controller/Component.mjs';
import ModularSurface      from './ModularSurface.mjs';

/**
 * @summary Controller for the Flat Torus ↔ Moduli Space (`H^2 / SL(2, Z)`) viewport, coordinating
 * preset switching, Teichmüller flow playback, discrete `T`/`S` `SL(2, Z)` lattice actions, overlay toggles,
 * keyboard shortcuts, and live telemetry formatting.
 *
 * @class Neo.examples.component.modularTorus.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.modularTorus.ViewportController'
         * @protected
         */
        className: 'Neo.examples.component.modularTorus.ViewportController'
    }

    /**
     * @summary Formats a CanvasWorker telemetry snapshot into a concise mathematical status line.
     * @param {Object} data Telemetry payload from {@link Neo.examples.component.modularTorus.Renderer#getTelemetry}.
     * @returns {String}
     * @protected
     */
    formatTelemetry(data) {
        let sign      = data.tau.y >= 0 ? '+' : '−',
            tauStr    = `${data.tau.x.toFixed(3)}${sign}${Math.abs(data.tau.y).toFixed(3)}i`,
            wordStr   = data.runLengths.length > 0 ? `[${data.runLengths.join(',')}]` : '[]',
            hoverText = data.hoverPlate
                ? ` · hover ${data.hoverPlate === 'torus' ? 'Λ (drag v₂)' : 'ℍ² (drag τ / aim)'}`
                : '';

        return `${data.presetLabel} · τ=${tauStr} · ℓ₁=${data.systole.toFixed(4)} (×${data.systoleMultiplicity}) · area=${data.area.toFixed(2)} · cusps=${data.cuspExcursions} (peak y=${data.maxHeight.toFixed(2)}) · cf=${wordStr} · t=${data.time.toFixed(2)}${hoverText}`
    }

    /**
     * @summary Applies the modular inversion generator `S: tau -> -1/tau` on the flat torus basis.
     */
    async onApplyS() {
        await this.getReference('canvas').applyModularAction('S')
    }

    /**
     * @summary Applies the modular Dehn twist generator `T: tau -> tau + 1` on the flat torus basis.
     */
    async onApplyT() {
        await this.getReference('canvas').applyModularAction('T', 1)
    }

    /**
     * @summary Handles keyboard actions emitted by the focused `ModuliCanvas` (`Space`, `R`, `1`–`4`).
     * @param {Object} data
     */
    async onCanvasKeyAction(data) {
        let me = this;

        if (data.action === 'toggleFlow') {
            me.onToggleFlow()
        } else if (data.action === 'reset') {
            await me.onResetClick()
        } else if (data.action === 'presetIndex') {
            let preset = ModularSurface.presets[data.index];

            if (preset) {
                me.onPresetChange({value: preset.id})
            }
        }
    }

    /**
     * @summary Switches the active modular torus preset and restores its default playback state.
     * @param {Object} data
     * @param {String} data.value
     */
    onPresetChange({value}) {
        if (!value) {
            return
        }

        let preset = ModularSurface.getPreset(value);

        this.getStateProvider().setData({
            playing      : preset.playing,
            preset       : preset.id,
            presetSummary: preset.summary
        })
    }

    /**
     * @summary Resets the current preset back to its canonical initial modulus, aim angle, and trail.
     */
    async onResetClick() {
        let me   = this,
            data = await me.getReference('canvas').resetPreset();

        if (data) {
            me.getStateProvider().setData('playing', Boolean(data.playing))
        }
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
     * @summary Toggles live Teichmüller geodesic flow playback.
     */
    onToggleFlow() {
        let sp = this.getStateProvider();
        sp.setData('playing', !sp.getData('playing'))
    }

    /**
     * @summary Toggles Farey Ford circles `C(p/q)` on the `H^2` plate.
     */
    onToggleFordCircles() {
        let sp = this.getStateProvider();
        sp.setData('showFordCircles', !sp.getData('showFordCircles'))
    }

    /**
     * @summary Toggles shortest primitive closed geodesic saddle connections on the flat torus plate.
     */
    onToggleSaddles() {
        let sp = this.getStateProvider();
        sp.setData('showSaddles', !sp.getData('showSaddles'))
    }

    /**
     * @summary Toggles the Dirichlet–Voronoi cell `D(Lambda)` and inscribed systole disk on the flat torus plate.
     */
    onToggleVoronoi() {
        let sp = this.getStateProvider();
        sp.setData('showVoronoi', !sp.getData('showVoronoi'))
    }
}

export default Neo.setupClass(ViewportController);
