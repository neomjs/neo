import ElementStore from './Store.mjs';
import Presets      from './Presets.mjs';
import Provider     from '../../../src/state/Provider.mjs';

const initialPreset = Presets.getPreset('chromatic-prism');

/**
 * @summary Shared workspace state provider owning the optical element store, active preset,
 * selection, auto-sweep toggle, and live main-thread freeze telemetry across windows.
 * @class Neo.examples.worker.neonOptics.BenchState
 * @extends Neo.state.Provider
 */
class BenchState extends Provider {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.BenchState'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.BenchState',
        /**
         * @member {Object} data
         */
        data: {
            autoSweep  : true,
            clockText  : 'Page clock --:--:--.-',
            freezeNote : '',
            presetId   : initialPreset.id,
            presetTitle: initialPreset.subtitle,
            selectedId : initialPreset.elements[1]?.id || initialPreset.elements[0]?.id || null,
            shareNote  : ''
        },
        /**
         * @member {Object} stores
         */
        stores: {
            elements: {
                module: ElementStore,
                data  : initialPreset.elements
            }
        }
    }
}

export default Neo.setupClass(BenchState);
