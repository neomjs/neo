import KleinianMath  from './KleinianMath.mjs';
import StateProvider from '../../../src/state/Provider.mjs';

const DEFAULT_PRESET = KleinianMath.presets[0];

/**
 * @summary Reactive `Neo.state.Provider` for the Indra's Pearls viewport.
 *
 * Holds active preset state, slice mode (`'grandma'` or `'maskit'`), continuous complex parameter
 * coordinates `(paramRe, paramIm)`, overlay toggles (`showPearls`, `showIsometric`), orbit playback,
 * discrete status announcements, live telemetry text, and reactive formulas formatting slider bounds,
 * badges, ARIA labels, and the header `presetSummary`.
 *
 * @class Neo.examples.component.kleinianPearls.ViewportStateProvider
 * @extends Neo.state.Provider
 */
class ViewportStateProvider extends StateProvider {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.kleinianPearls.ViewportStateProvider'
         * @protected
         */
        className: 'Neo.examples.component.kleinianPearls.ViewportStateProvider',
        /**
         * @member {Object} data
         * @reactive
         */
        data: {
            announcementText: '',
            mode            : DEFAULT_PRESET.mode,
            paramIm         : DEFAULT_PRESET.paramIm,
            paramRe         : DEFAULT_PRESET.paramRe,
            playing         : DEFAULT_PRESET.playing,
            preset          : DEFAULT_PRESET.id,
            showIsometric   : false,
            showLimit       : true,
            showPearls      : true,
            telemetryText   : 'Initializing CanvasWorker Kleinian limit set…'
        },
        /**
         * @member {Object} formulas
         * @reactive
         */
        formulas: {
            imAriaLabel  : data => data.mode === 'maskit' ? 'Maskit imaginary parameter Im mu' : 'Grandma imaginary trace v',
            imLabel      : data => `${data.mode === 'maskit' ? 'Im μ' : 'v'} ${Number(data.paramIm).toFixed(2)}`,
            imMax        : data => (KleinianMath.bounds[data.mode] || KleinianMath.bounds.grandma).imMax,
            imMin        : data => (KleinianMath.bounds[data.mode] || KleinianMath.bounds.grandma).imMin,
            presetSummary: ({mode, paramIm, paramRe, preset}) => {
                let item = KleinianMath.getPreset(preset),
                    nr   = Number(paramRe),
                    ni   = Number(paramIm);

                if (item.mode === mode && Math.abs(nr - item.paramRe) < 1e-3 && Math.abs(ni - item.paramIm) < 1e-3) {
                    return item.summary
                }

                let coord = mode === 'maskit'
                    ? `μ = ${nr.toFixed(3)} + ${ni.toFixed(3)}i`
                    : `tₐ = ${nr.toFixed(2)} + ${ni.toFixed(2)}i`;

                return `Custom ${mode === 'maskit' ? 'Maskit' : 'Grandma'} slice ${coord} · Reset restores ${item.label}`
            },
            reAriaLabel: data => data.mode === 'maskit' ? 'Maskit real parameter Re mu' : 'Grandma real trace u',
            reLabel    : data => `${data.mode === 'maskit' ? 'Re μ' : 'u'} ${Number(data.paramRe).toFixed(2)}`,
            reMax      : data => (KleinianMath.bounds[data.mode] || KleinianMath.bounds.grandma).reMax,
            reMin      : data => (KleinianMath.bounds[data.mode] || KleinianMath.bounds.grandma).reMin
        }
    }
}

export default Neo.setupClass(ViewportStateProvider);
