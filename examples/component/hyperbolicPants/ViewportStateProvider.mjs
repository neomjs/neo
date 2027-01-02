import PantsMath     from './PantsMath.mjs';
import StateProvider from '../../../src/state/Provider.mjs';

const DEFAULT_PRESET = PantsMath.presets[0];

/**
 * @summary Reactive `Neo.state.Provider` for the Hyperbolic Pair of Pants viewport.
 *
 * Holds active preset state, continuous cuff lengths `(l1, l2, l3)`, overlay toggles (`showCollars`,
 * `showTiling`, `showAltitudes`), sweep playback, discrete announcement text, live telemetry text,
 * and reactive formulas formatting the three slider badges (`β₁`, `β₂`, `β₃`) and the header `presetSummary`
 * (which describes the active preset only while its canonical cuff lengths hold).
 *
 * @class Neo.examples.component.hyperbolicPants.ViewportStateProvider
 * @extends Neo.state.Provider
 */
class ViewportStateProvider extends StateProvider {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.hyperbolicPants.ViewportStateProvider'
         * @protected
         */
        className: 'Neo.examples.component.hyperbolicPants.ViewportStateProvider',
        /**
         * @member {Object} data
         * @reactive
         */
        data: {
            announcementText: '',
            l1              : DEFAULT_PRESET.l1,
            l2              : DEFAULT_PRESET.l2,
            l3              : DEFAULT_PRESET.l3,
            preset          : DEFAULT_PRESET.id,
            showAltitudes   : true,
            showCollars     : true,
            showTiling      : true,
            sweeping        : DEFAULT_PRESET.sweep,
            telemetryText   : 'Initializing CanvasWorker hyperbolic pair of pants…'
        },
        /**
         * @member {Object} formulas
         * @reactive
         */
        formulas: {
            l1Label      : data => `β₁ ${Number(data.l1).toFixed(2)}`,
            l2Label      : data => `β₂ ${Number(data.l2).toFixed(2)}`,
            l3Label      : data => `β₃ ${Number(data.l3).toFixed(2)}`,
            presetSummary: ({l1, l2, l3, preset}) => {
                let item = PantsMath.getPreset(preset),
                    n1   = Number(l1),
                    n2   = Number(l2),
                    n3   = Number(l3);

                return Math.abs(n1 - item.l1) < 1e-4 && Math.abs(n2 - item.l2) < 1e-4 && Math.abs(n3 - item.l3) < 1e-4
                    ? item.summary
                    : `Custom cuffs ℓ=(${n1.toFixed(2)}, ${n2.toFixed(2)}, ${n3.toFixed(2)}) · Reset restores ${item.label}`
            }
        }
    }
}

export default Neo.setupClass(ViewportStateProvider);
