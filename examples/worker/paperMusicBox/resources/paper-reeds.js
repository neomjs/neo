/**
 * The native paper-reeds element owns this mounted instrument's AudioContext. Its Neo host
 * publishes numbered strikes. Only a trusted gesture in the instrument unlocks its sound.
 */
class PaperReeds extends HTMLElement {
    static observedAttributes = ['data-strikes', 'data-muted'];

    sequence = 0;
    voices = new Set();

    connectedCallback() {
        let me = this;
        me.owner = me.closest('.paper-music-box');
        me.abort = new AbortController();
        for (let type of ['pointerdown', 'keydown', 'click']) {
            me.owner?.addEventListener(
                type,
                event => {
                    if (event.isTrusted && event.target.closest('.pm-canvas, [data-box-action]'))
                        me.unlock();
                },
                {capture: true, signal: me.abort.signal}
            );
        }
        document.addEventListener(
            'visibilitychange',
            () => {
                if (document.hidden) me.closeAudio();
            },
            {signal: me.abort.signal}
        );
        window.addEventListener('pagehide', () => me.closeAudio(), {signal: me.abort.signal});
    }

    disconnectedCallback() {
        this.abort?.abort();
        this.closeAudio();
    }

    /** @summary Starts the audio clock inside the user's gesture. */
    unlock() {
        let me = this;
        if (me.audio?.state === 'running') return;
        try {
            if (!me.audio || me.audio.state === 'closed') {
                me.audio = new AudioContext();
                me.master = me.audio.createGain();
                me.master.gain.value = me.getAttribute('data-muted') === 'true' ? 0 : 0.3;
                me.master.connect(me.audio.destination);
            }
            me.audio.resume().catch(() => me.reportUnavailable());
        } catch {
            me.reportUnavailable();
        }
    }

    /** @summary Leaves the editor and MIDI export usable if the browser lacks an audio output. */
    reportUnavailable() {
        if (this.owner) this.owner.dataset.reedsUnavailable = 'true';
    }

    closeAudio() {
        let me = this,
            audio = me.audio;
        me.audio = null;
        me.master = null;
        me.voices.clear();
        if (audio && audio.state !== 'closed') audio.close().catch(() => {});
    }

    /** @param {String} name Changed transport attribute.
     * @param {String|null} previous Previous attribute.
     * @param {String|null} value New stamped strikes or mute setting. */
    attributeChangedCallback(name, previous, value) {
        let me = this;
        if (name === 'data-muted') {
            if (me.audio && me.master)
                me.master.gain.setTargetAtTime(value === 'true' ? 0 : 0.3, me.audio.currentTime, 0.012);
        } else if (value) {
            let recent;
            try {
                recent = JSON.parse(value);
            } catch {
                return;
            }
            if (!Array.isArray(recent)) return;
            for (let [serial, mask, when] of recent) {
                if (serial <= me.sequence) continue;
                me.sequence = serial;
                if (!me.audio || !me.master || document.hidden || Date.now() - when > 500) continue;
                me.pluck(mask, me.audio.currentTime + 0.006 + Math.max(0, when - Date.now()) / 1000);
            }
        }
    }

    /** @summary A tine has a long fundamental and two shorter, inharmonic bell partials.
     * @param {Number} mask Tines plucked together.
     * @param {Number} time Audio clock time at which they meet the comb. */
    pluck(mask, time) {
        let me = this,
            audio = me.audio,
            notes = (me.getAttribute('data-pitches') || '').split(',').map(Number);
        notes.forEach((note, row) => {
            if (!(mask & (1 << row))) return;
            let frequency = 440 * 2 ** ((note - 69) / 12);
            for (let [ratio, weight, decay] of [
                [1, 0.34, 1.15],
                [2.756, 0.12, 0.42],
                [5.4, 0.038, 0.17]
            ]) {
                let osc = audio.createOscillator(),
                    gain = audio.createGain();
                if (me.voices.size >= 96) {
                    let oldest = me.voices.values().next().value;
                    oldest.stop();
                    me.voices.delete(oldest);
                }
                osc.frequency.value = frequency * ratio;
                gain.gain.setValueAtTime(0.00001, time);
                gain.gain.exponentialRampToValueAtTime(weight, time + 0.004);
                gain.gain.exponentialRampToValueAtTime(0.00001, time + decay);
                osc.connect(gain).connect(me.master);
                osc.onended = () => {
                    me.voices.delete(osc);
                    osc.disconnect();
                    gain.disconnect();
                };
                me.voices.add(osc);
                osc.start(time);
                osc.stop(time + decay + 0.02);
            }
        });
    }
}

if (!customElements.get('paper-reeds')) customElements.define('paper-reeds', PaperReeds);
