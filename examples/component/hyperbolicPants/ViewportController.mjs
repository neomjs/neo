import ComponentController from '../../../src/controller/Component.mjs';
import PantsMath           from './PantsMath.mjs';

/**
 * @summary Controller for the Hyperbolic Pair of Pants viewport, coordinating preset selection, live
 * continuous cuff-length slider mutations (`β₁`, `β₂`, `β₃`), sweep playback, geometric overlay toggles,
 * keyboard shortcuts, and mathematical telemetry formatting.
 *
 * @class Neo.examples.component.hyperbolicPants.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.hyperbolicPants.ViewportController'
         * @protected
         */
        className: 'Neo.examples.component.hyperbolicPants.ViewportController'
    }

    /**
     * @summary Applies a cuff-length slider update (`l1`, `l2`, or `l3`) onto the reactive StateProvider.
     * @param {Object} data
     * @param {Object} data.component
     * @param {Number} data.nextValue
     * @protected
     */
    applyCuffSliderValue({component, nextValue}) {
        let key = component?.cuffKey;

        if (!key || !Number.isFinite(nextValue)) {
            return
        }

        let sp      = this.getStateProvider(),
            clamped = Number(PantsMath.clampLength(nextValue).toFixed(2));

        if (Math.abs(sp.getData(key) - clamped) > 1e-4) {
            sp.setData(key, clamped)
        }
    }

    /**
     * @summary Formats a CanvasWorker telemetry snapshot into a concise mathematical status line.
     * @param {Object} data Telemetry payload from {@link Neo.examples.component.hyperbolicPants.canvas.Renderer#getTelemetry}.
     * @returns {String}
     * @protected
     */
    formatTelemetry(data) {
        let fateLabels = {
                cuff1    : 'returns β₁ (simple)',
                cuff2    : 'hits β₂',
                cuff3    : 'hits β₃',
                self     : 'self-intersects ×',
                spiraling: 'spirals'
            },
            fateText   = fateLabels[data.fate] || data.fate,
            deg        = ((data.theta * 180) / Math.PI).toFixed(1),
            sheetLabel = data.sheet > 0 ? 'H⁺' : 'H⁻',
            w1         = data.collarWidths[0].toFixed(2),
            w2         = data.collarWidths[1].toFixed(2),
            w3         = data.collarWidths[2].toFixed(2),
            seamUnit   = data.crossings === 1 ? 'seam' : 'seams';

        return `ℓ=(${data.l1.toFixed(2)}, ${data.l2.toFixed(2)}, ${data.l3.toFixed(2)}) · x=${data.x.toFixed(3)} (${sheetLabel}) · θ=${deg}° · ${fateText} (${data.crossings} ${seamUnit}, L=${data.totalLength.toFixed(2)}) · D=${data.D.toFixed(2)} · B₂=${data.B2.toFixed(2)} · B₃=${data.B3.toFixed(2)} · w=(${w1}, ${w2}, ${w3})`
    }

    /**
     * @summary Handles keyboard actions emitted by the focused `PantsCanvas` (`Space`, `R`, `1`–`4`).
     * @param {Object} data
     */
    async onCanvasKeyAction(data) {
        let me = this;

        if (data.action === 'toggleSweep') {
            me.onToggleSweep()
        } else if (data.action === 'reset') {
            await me.onResetClick()
        } else if (data.action === 'presetIndex') {
            let preset = PantsMath.presets[data.index];

            preset && me.onPresetChange({value: preset.id})
        }
    }

    /**
     * @summary Pauses the `Sweep` button state when the user directly grabs the canvas basepoint or bar.
     */
    onCanvasPointerInteract() {
        let sp = this.getStateProvider();

        if (sp.getData('sweeping')) {
            sp.setData('sweeping', false)
        }
    }

    /**
     * @summary Commits a cuff-length slider value change and announces the new length.
     * @param {Object} data
     */
    onCuffSliderChange(data) {
        this.applyCuffSliderValue({component: data.component, nextValue: data.value})
    }

    /**
     * @summary Streams live cuff-length updates during continuous slider dragging.
     * @param {Object} data
     */
    onCuffSliderDrag(data) {
        this.applyCuffSliderValue({component: data.component, nextValue: data.rawValue})
    }

    /**
     * @summary Switches the active pair-of-pants preset and syncs cuff lengths, summary, and sweep state.
     * @param {Object} data
     * @param {String} data.value
     */
    onPresetChange({value}) {
        if (!value) {
            return
        }

        let preset = PantsMath.getPreset(value);

        this.getStateProvider().setData({
            announcementText: `Preset ${preset.label}.`,
            l1              : preset.l1,
            l2              : preset.l2,
            l3              : preset.l3,
            preset          : preset.id,
            presetSummary   : preset.summary,
            sweeping        : preset.sweep
        })
    }

    /**
     * @summary Resets the active preset back to its canonical cuff lengths, basepoint, angle, and sweep state.
     */
    async onResetClick() {
        let me     = this,
            sp     = me.getStateProvider(),
            preset = PantsMath.getPreset(sp.getData('preset')),
            data   = await me.getReference('canvas').resetPreset();

        if (data) {
            sp.setData({
                announcementText: `Reset ${preset.label}.`,
                l1              : preset.l1,
                l2              : preset.l2,
                l3              : preset.l3,
                presetSummary   : preset.summary,
                sweeping        : Boolean(data.sweeping)
            })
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
     * @summary Toggles concurrent altitudes `A_1, A_2, A_3` and orthocenter marker `O`.
     */
    onToggleAltitudes() {
        let sp = this.getStateProvider();

        sp.setData('showAltitudes', !sp.getData('showAltitudes'))
    }

    /**
     * @summary Toggles Keen–Buser standard collar hypercycles.
     */
    onToggleCollars() {
        let sp = this.getStateProvider();

        sp.setData('showCollars', !sp.getData('showCollars'))
    }

    /**
     * @summary Toggles continuous `x`-sweep animation along cuff `beta_1`.
     */
    onToggleSweep() {
        let sp       = this.getStateProvider(),
            sweeping = !sp.getData('sweeping');

        sp.setData({
            announcementText: `Cuff sweep ${sweeping ? 'running' : 'paused'}.`,
            sweeping
        })
    }

    /**
     * @summary Toggles the universal cover Coxeter reflection tiling beyond `H+ cup H-`.
     */
    onToggleTiling() {
        let sp = this.getStateProvider();

        sp.setData('showTiling', !sp.getData('showTiling'))
    }
}

export default Neo.setupClass(ViewportController);
