import HopfMath      from './HopfMath.mjs';
import StateProvider from '../../../src/state/Provider.mjs';

const DEFAULT_PRESET = HopfMath.presets[0];

/**
 * @summary Reactive `Neo.state.Provider` for the Hopf Fibration (`S³ → S²`) viewport.
 *
 * Holds active preset id, 4D isoclinic flow angle `psiDeg`, base colatitude `thetaDeg`, motion & overlay
 * toggles (`spin3d`, `flow4d`, `showTorus`, `paintMode`), painted fiber count, discrete accessibility
 * `announcementText`, live `telemetryText`, and reactive formulas formatting slider badges (`ψ`, `θ`)
 * and the header `presetSummary`.
 *
 * @class Neo.examples.component.hopfFibration.ViewportStateProvider
 * @extends Neo.state.Provider
 */
class ViewportStateProvider extends StateProvider {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.hopfFibration.ViewportStateProvider'
         * @protected
         */
        className: 'Neo.examples.component.hopfFibration.ViewportStateProvider',
        /**
         * @member {Object} data
         * @reactive
         */
        data: {
            announcementText: '',
            flow4d          : false,
            paintedCount    : 0,
            paintMode       : false,
            preset          : DEFAULT_PRESET.id,
            psiDeg          : DEFAULT_PRESET.psiDeg,
            showTorus       : DEFAULT_PRESET.showTorus,
            spin3d          : false,
            telemetryText   : 'Initializing CanvasWorker Hopf Fibration (S³ → S²)...',
            thetaDeg        : DEFAULT_PRESET.thetaDeg
        },
        /**
         * @member {Object} formulas
         * @reactive
         */
        formulas: {
            presetSummary: ({paintedCount, preset}) => {
                let item = HopfMath.getPreset(preset);

                return paintedCount > 0
                    ? `${item.summary} · +${paintedCount} painted S²`
                    : item.summary
            },
            psiLabel     : data => `ψ 4D ${Math.round(Number(data.psiDeg))}°`,
            thetaDisabled: data => data.preset === 'hopfLink',
            thetaLabel   : data => `θ lat ${Math.round(Number(data.thetaDeg))}°`
        }
    }
}

export default Neo.setupClass(ViewportStateProvider);
