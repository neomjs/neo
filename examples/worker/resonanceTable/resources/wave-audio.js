/**
 * Zero-dependency Web Audio API synthesizer Custom Element (`<wave-audio>`) for Resonance Table.
 *
 * Runs strictly on the main thread, starts muted, unlocks an `AudioContext` only from an explicit
 * trusted user gesture on `[data-rt-audio-toggle]`, smoothly modulates dual harmonic oscillators via
 * `setTargetAtTime` from live hydrophone RMS readings without clicks or clipping, and tears down
 * cleanly on mute, tab hide (`visibilitychange`), `pagehide`, or element removal.
 */
(() => {
    const
        MASTER_GAIN_CAP = 0.24,
        RAMP_TIME_SEC   = 0.045,
        MUTE_RAMP_SEC   = 0.015;

    function clamp(value, min, max) {
        const num = Number(value);
        if (!Number.isFinite(num)) return min;
        return Math.max(min, Math.min(max, num));
    }

    class WaveAudioElement extends HTMLElement {
        static observedAttributes = ['data-enabled', 'data-freq', 'data-phase', 'data-probe-a', 'data-probe-b'];

        constructor() {
            super();
            this.abort  = null;
            this.audio  = null;
            this.filter = null;
            this.gainA  = null;
            this.gainB  = null;
            this.master = null;
            this.oscA   = null;
            this.oscB   = null;
            this.owner  = null;
            this.value  = 'closed';
        }

        isAudioLive() {
            return Boolean(this.audio && this.audio.state !== 'closed');
        }

        setAudioState(state, notify = false) {
            const prev = this.getAttribute('data-audio-state');

            this.value = state;
            this.setAttribute('data-audio-state', state);

            if (notify || prev !== state) {
                this.dispatchEvent(new Event('change', {bubbles: true}));
            }
        }

        connectedCallback() {
            this.abort?.abort();
            this.abort = new AbortController();
            const signal = this.abort.signal;

            this.owner = this.closest('.resonance-table-viewport') || document;

            const onGesture = event => {
                if (!event.isTrusted) return;
                if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;
                const toggle = event.target?.closest?.('.resonance-audio-btn, [data-rt-audio-toggle]');
                if (!toggle) return;

                // When the user activates the Listen control while muted or after shutdown, unlock
                // synchronously inside the trusted gesture turn; when already live, the App Worker
                // click flips `data-enabled="false"` to close cleanly.
                if (this.getAttribute('data-enabled') !== 'true' || !this.isAudioLive()) {
                    this.unlock();
                }
            };

            for (const type of ['pointerdown', 'click', 'keydown']) {
                this.owner.addEventListener(type, onGesture, {capture: true, signal});
            }

            document.addEventListener('visibilitychange', () => {
                if (document.hidden) {
                    this.closeAudio('closed', true);
                }
            }, {signal});

            window.addEventListener('pagehide', () => {
                this.closeAudio('closed', true);
            }, {signal});
        }

        disconnectedCallback() {
            this.abort?.abort();
            this.abort = null;
            this.closeAudio('closed', false);
        }

        attributeChangedCallback(name, oldValue, newValue) {
            if (oldValue === newValue) return;

            if (name === 'data-enabled') {
                if (newValue !== 'true') {
                    this.closeAudio('closed', false);
                    return;
                }

                if (!this.isAudioLive()) {
                    const reason = this.getAttribute('data-audio-state') === 'unavailable' ? 'unavailable' : 'closed';
                    this.setAudioState(reason, true);
                    return;
                }
            }

            this.applyModulation();
        }

        unlock() {
            if (this.isAudioLive()) {
                const ctx = this.audio;
                if (ctx.state === 'suspended') {
                    ctx.resume().then(() => {
                        if (this.audio === ctx) this.applyModulation();
                    }).catch(() => {
                        if (this.audio === ctx) this.closeAudio('unavailable', true);
                    });
                }
                this.applyModulation();
                return;
            }

            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (typeof AudioCtx !== 'function') {
                this.setAudioState('unavailable', true);
                return;
            }

            try {
                const ctx    = new AudioCtx(),
                      master = ctx.createGain(),
                      filter = ctx.createBiquadFilter(),
                      gainA  = ctx.createGain(),
                      gainB  = ctx.createGain(),
                      oscA   = ctx.createOscillator(),
                      oscB   = ctx.createOscillator(),
                      now    = ctx.currentTime;

                filter.type            = 'lowpass';
                filter.frequency.value = 1350;
                filter.Q.value         = 0.7;

                oscA.type = 'sine';
                oscB.type = 'triangle';

                gainA.gain.setValueAtTime(0, now);
                gainB.gain.setValueAtTime(0, now);
                master.gain.setValueAtTime(0, now);

                oscA.connect(gainA);
                oscB.connect(gainB);
                gainA.connect(filter);
                gainB.connect(filter);
                filter.connect(master);
                master.connect(ctx.destination);

                oscA.start(now);
                oscB.start(now);

                this.audio  = ctx;
                this.master = master;
                this.filter = filter;
                this.gainA  = gainA;
                this.gainB  = gainB;
                this.oscA   = oscA;
                this.oscB   = oscB;

                ctx.addEventListener?.('statechange', () => {
                    if (this.audio === ctx && ctx.state === 'closed') {
                        this.closeAudio('closed', true);
                    }
                });

                this.setAudioState('active');

                if (ctx.state === 'suspended') {
                    ctx.resume().then(() => {
                        if (this.audio === ctx) this.applyModulation();
                    }).catch(() => {
                        if (this.audio === ctx) this.closeAudio('unavailable', true);
                    });
                }

                this.applyModulation();
            } catch {
                this.closeAudio('unavailable', true);
            }
        }

        applyModulation() {
            if (!this.audio || !this.master || this.audio.state === 'closed') {
                return;
            }

            const enabled = this.getAttribute('data-enabled') === 'true';
            const now     = this.audio.currentTime;

            if (!enabled || document.hidden) {
                this.master.gain.setTargetAtTime(0, now, MUTE_RAMP_SEC);
                return;
            }

            const freqRaw  = clamp(this.getAttribute('data-freq'), 12, 70),
                  baseHz   = clamp(freqRaw * 6.0, 110, 440),
                  phaseDeg = clamp(this.getAttribute('data-phase'), 0, 180),
                  rmsA     = clamp(this.getAttribute('data-probe-a'), 0, 2.5),
                  rmsB     = clamp(this.getAttribute('data-probe-b'), 0, 2.5),
                  // Soft-saturating perceptual curve so moving from dark node -> antinode is dramatic without clipping.
                  levelA   = clamp(Math.tanh(rmsA * 1.15) * 0.62, 0.002, 0.62),
                  levelB   = clamp(Math.tanh(rmsB * 1.15) * 0.42, 0.002, 0.42),
                  detune   = (phaseDeg / 180) * 14;

            this.oscA.frequency.setTargetAtTime(baseHz, now, RAMP_TIME_SEC);
            this.oscB.frequency.setTargetAtTime(baseHz * 1.498, now, RAMP_TIME_SEC);
            this.oscB.detune.setTargetAtTime(detune, now, RAMP_TIME_SEC);
            this.gainA.gain.setTargetAtTime(levelA, now, RAMP_TIME_SEC);
            this.gainB.gain.setTargetAtTime(levelB, now, RAMP_TIME_SEC);
            this.master.gain.setTargetAtTime(MASTER_GAIN_CAP, now, RAMP_TIME_SEC);
        }

        closeAudio(reason = 'closed', notify = true) {
            const ctx        = this.audio,
                  master     = this.master,
                  oscA       = this.oscA,
                  oscB       = this.oscB,
                  wasEnabled = this.getAttribute('data-enabled') === 'true';

            this.audio  = null;
            this.master = null;
            this.filter = null;
            this.gainA  = null;
            this.gainB  = null;
            this.oscA   = null;
            this.oscB   = null;

            if (ctx) {
                try {
                    if (master && ctx.state !== 'closed') {
                        master.gain.setTargetAtTime(0, ctx.currentTime, MUTE_RAMP_SEC);
                    }
                } catch { /* ignore teardown race */ }

                try { oscA?.stop(); } catch { /* already stopped */ }
                try { oscB?.stop(); } catch { /* already stopped */ }
                try { oscA?.disconnect(); } catch { /* noop */ }
                try { oscB?.disconnect(); } catch { /* noop */ }

                if (ctx.state !== 'closed') {
                    ctx.close().catch(() => {});
                }
            }

            if (ctx || wasEnabled || reason === 'unavailable') {
                this.setAudioState(reason, notify);
            }
        }
    }

    if (!customElements.get('wave-audio')) {
        customElements.define('wave-audio', WaveAudioElement);
    }
})();
