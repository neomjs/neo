import Component from '../../../src/component/Base.mjs';

/**
 * @summary App-Worker VDOM host for the `<wave-audio>` main-thread Web Audio interferometer element.
 *
 * Bridges live hydrophone RMS amplitude, emitter frequency, phase offset, and user mute state across
 * the VDOM attribute boundary to `resources/wave-audio.js` without loading Web Audio APIs in the
 * App Worker. Starts muted and unlocks audio strictly on a trusted `Listen` click on the main thread.
 *
 * @class Neo.examples.worker.resonanceTable.AudioSynth
 * @extends Neo.component.Base
 */
class AudioSynth extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.resonanceTable.AudioSynth'
         * @protected
         */
        className: 'Neo.examples.worker.resonanceTable.AudioSynth',
        /**
         * @member {String[]} cls=['resonance-audio-synth']
         * @reactive
         */
        cls: ['resonance-audio-synth'],
        /**
         * @member {Object[]} domListeners
         */
        domListeners: [{
            change: 'onDomChange'
        }],
        /**
         * @member {Object} _vdom
         */
        _vdom: {
            'aria-hidden' : 'true',
            'data-enabled': 'false',
            'data-freq'   : '38',
            'data-phase'  : '0',
            'data-probe-a': '0',
            'data-probe-b': '0',
            tag           : 'wave-audio'
        }
    }

    /**
     * @summary Relays main-thread `<wave-audio>` lifecycle changes (`'active'`, `'closed'`, `'unavailable'`) to App Worker listeners.
     * @param {Object} data Delegated DOM `change` payload from `Neo.main.DomEvents`
     * @protected
     */
    onDomChange(data) {
        let state = data?.value || data?.target?.data?.audioState || 'closed';

        this.fire('audioStateChange', {
            component: this,
            state
        })
    }

    /**
     * @summary Pushes live mute, frequency, phase, and dual-probe RMS levels onto `<wave-audio>`.
     * @param {Object}  data
     * @param {Boolean} data.enabled   Whether audio listening is toggled on
     * @param {Number}  [data.freqHz]  Active emitter drive frequency (UI Hz scale)
     * @param {Number}  [data.phaseDeg] Inter-probe phase difference in degrees
     * @param {Number}  [data.rmsA]    Probe A RMS wave amplitude
     * @param {Number}  [data.rmsB]    Probe B RMS wave amplitude
     */
    sync({enabled=false, freqHz=38, phaseDeg=0, rmsA=0, rmsB=0}) {
        let me      = this,
            root    = me.getVdomRoot(),
            nextEn  = String(Boolean(enabled)),
            nextFrq = String(Math.round(freqHz || 38)),
            nextPh  = String(Math.round(phaseDeg || 0)),
            nextA   = Number(rmsA || 0).toFixed(3),
            nextB   = Number(rmsB || 0).toFixed(3);

        if (
            root['data-enabled'] === nextEn  &&
            root['data-freq']    === nextFrq &&
            root['data-phase']   === nextPh  &&
            root['data-probe-a'] === nextA   &&
            root['data-probe-b'] === nextB
        ) {
            return
        }

        Object.assign(root, {
            'data-enabled': nextEn,
            'data-freq'   : nextFrq,
            'data-phase'  : nextPh,
            'data-probe-a': nextA,
            'data-probe-b': nextB
        });

        me.update()
    }
}

export default Neo.setupClass(AudioSynth);
