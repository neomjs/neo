/**
 * @summary Soft sustained voices carry the tidal swell. Moving bodies pluck
 * notes as they travel and strike a brighter bell at closest approach.
 * Only the native Sound control can start an audio context.
 */
class OrbitalSynth extends HTMLElement {
    static observedAttributes = ['data-signal']

    // Root in Hz, then semitone intervals. The simulation supplies the rhythm.
    static scores = {
        bridge  : {root: 73.42, notes: [19, 26, 31, 28, 35, 31, 26, 24], stride: 128},
        binary  : {root: 55,    notes: [19, 24, 26, 19, 22, 31],         stride: 60},
        eight   : {root: 82.41, notes: [24, 31, 36, 33, 28, 26, 31],     stride: 282},
        assist  : {root: 98,    notes: [12, 19, 21, 26, 31, 28, 24],     stride: 142},
        original: {root: 65.41, notes: [24, 31, 34, 27, 19, 31, 36],     stride: 370}
    }

    /** @summary Listen to the trusted click, including a native keyboard activation. */
    connectedCallback() {
        let me     = this,
            signal = (me.events = new AbortController()).signal;

        me.setState('muted');
        me.closest('.gravity-instruments').addEventListener('click', event => {
            if (event.isTrusted && !document.hidden && event.target.closest('.gravity-sound:not(:disabled)')) {
                me.audio ? me.stop('muted', true) : me.start()
            }
        }, {capture: true, signal});

        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                me.stop()
            }
        }, {signal});
        window.addEventListener('pagehide', () => me.stop(), {signal})
    }

    /** @summary A removed control must never leave an oscillator running. */
    disconnectedCallback() {
        this.events?.abort();
        this.stop()
    }

    /** @summary Main-thread envelopes continue while the page is busy. */
    attributeChangedCallback(name, oldValue, value) {
        let me = this;

        if (value === 'off') {
            me.stop()
        } else if (me.audio && me.value === 'active') {
            if (!value || value === 'paused') {
                me.gain.gain.setTargetAtTime(0, me.audio.currentTime, .025)
            } else {
                me.tune(JSON.parse(value))
            }
        }
    }

    /** @summary Make a diffuse stereo tail from two independent decaying noise bursts. */
    createRoom() {
        let {audio, mix} = this,
            room         = audio.createConvolver(),
            wet          = audio.createGain(),
            impulse      = audio.createBuffer(2, audio.sampleRate * 3, audio.sampleRate);

        for (let channel = 0; channel < 2; channel++) {
            let data = impulse.getChannelData(channel);

            for (let i = 0; i < data.length; i++) {
                data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 4
            }
        }

        room.buffer = impulse;
        wet.gain.value = .94;
        mix.connect(room).connect(wet).connect(this.gain)
    }

    /** @summary Start the bass, two middle voices and two slightly detuned high voices in silence. */
    createVoices() {
        let {audio, mix} = this,
            warm         = audio.createPeriodicWave(new Float32Array(6), new Float32Array([0, 1, .43, .19, .07, .025]));

        return [0, 1, 2, 3, 4].map(index => {
            let osc   = audio.createOscillator(),
                level = audio.createGain(),
                pan   = audio.createStereoPanner();

            level.gain.value = 0;
            if (index < 2) osc.setPeriodicWave(warm);
            osc.connect(level).connect(pan).connect(mix);
            osc.start();
            return {osc, level, pan}
        })
    }

    /** @summary Pan gently toward the source without losing the opposite channel. */
    pan(x) {
        return .74 * Math.tanh(x / 320)
    }

    /** @summary Use the upper register for close passes and vary travelling notes with orbital height. */
    pitch(body, kind) {
        let {root, notes} = this.score,
            note          = notes[this.note++ % notes.length];

        if (kind === 'merger') return root;
        if (kind === 'pass') {
            if (note < 24) note += 12
        } else if (body.y > 80 && note >= 26) {
            note -= 12
        } else if (body.type === 'star' && body.y < -80 && note < 25) {
            note += 12
        }

        return root * 2 ** (note / 12)
    }

    /**
     * @summary A passing body rings a glass bell. A merger leaves a low, descending
     * resonance. The partials share a pan position but decay at different rates.
     * @param {Object} body
     * @param {String} kind
     */
    ring(body, kind) {
        let me             = this,
            {audio}        = me,
            pan            = audio.createStereoPanner(),
            merger         = kind === 'merger',
            pass           = kind === 'pass',
            frequency      = me.pitch(body, kind),
            start          = audio.currentTime + .008,
            star           = body.type === 'star',
            attack         = merger ? .07 : pass ? .023 : star ? .12 : .038,
            strength       = merger ? .24 : (pass ? .112 : .074) * (.48 + .52 * me.swell),
            partials       = merger
                ? [[1, 1, 7], [2, .58, 6], [3, .42, 5], [4, .23, 4], [6, .13, 3]]
                : [[1, 1, 5.2], [2.004, .37, 3.3], [3.992, .16, 1.7], [5.41, .045, .6]];

        if (star && !merger) {
            partials.push([3.006, .22, 6, .44], [4.013, .12, 5, .67])
        }

        pan.pan.value = me.pan(body.x);
        pan.connect(me.mix);

        for (let [ratio, amplitude, tail, rise=attack] of partials) {
            let osc  = audio.createOscillator(),
                gain = audio.createGain(),
                hz   = frequency * ratio;

            osc.frequency.setValueAtTime(merger ? hz * 1.22 : hz, start);
            if (merger) osc.frequency.exponentialRampToValueAtTime(hz, start + .55);
            gain.gain.setValueAtTime(0, start);
            gain.gain.linearRampToValueAtTime(strength * amplitude, start + rise);
            gain.gain.exponentialRampToValueAtTime(.00001, start + rise + tail);
            osc.connect(gain).connect(pan);
            osc.start(start);
            osc.stop(start + rise + tail + .01)
        }
    }

    /** @summary Report the actual context state to the Neo button. */
    setState(state) {
        if (this.value !== state) {
            this.value = this.dataset.state = state;
            this.dispatchEvent(new Event('change', {bubbles: true}))
        }
    }

    /** @summary Construct the graph synchronously on activation, with one shared release envelope. */
    async start() {
        let me = this,
            audio;

        try {
            let Audio = window.AudioContext || window.webkitAudioContext;

            audio = me.audio = new Audio();
            me.gain = audio.createGain();
            me.gain.gain.value = 0;
            me.gain.connect(audio.destination);
            me.mix = audio.createGain();
            me.mix.connect(me.gain);
            me.createRoom();
            me.voices = me.createVoices();
            await audio.resume();

            if (me.audio === audio) {
                audio.state === 'running' ? me.setState('active') : me.stop('unavailable')
            }
        } catch {
            if (!audio || me.audio === audio) {
                me.stop('unavailable')
            }
        }
    }

    /**
     * @summary Mute with a short release. Hide and teardown close immediately.
     * @param {String} [state='muted']
     * @param {Boolean} [fade=false]
     */
    stop(state='muted', fade=false) {
        let me            = this,
            {audio, gain} = me;

        me.audio = me.gain = me.mix = me.voices = me.previous = null;
        me.setState(state);

        if (audio && audio.state !== 'closed') {
            let close = () => audio.close().catch(() => {});

            if (fade && gain && audio.state === 'running') {
                gain.gain.setTargetAtTime(0, audio.currentTime, .006);
                setTimeout(close, 40)
            } else {
                close()
            }
        }
    }

    /**
     * @summary Give mergers and closest approaches priority over the softer notes
     * played as bodies travel. Ignore drift once the tidal pull subsides.
     * @param {Object[]} bodies
     * @param {Number} now
     */
    strike(bodies, now) {
        let me       = this,
            previous = me.previous,
            kind     = 'orbit',
            target;

        for (let body of bodies) {
            let old = previous?.find(item => item.id === body.id);

            body.travel = old ? old.travel + Math.hypot(body.x - old.x, body.y - old.y) : 0;

            if (old && body.mass > old.mass && bodies.length < previous.length) {
                target = body;
                kind = 'merger'
            } else if (kind !== 'merger' && old?.closing && !body.closing && old.near === body.near && body.tide > .03) {
                if (kind !== 'pass' || body.tide > target.tide) {
                    target = body;
                    kind = 'pass'
                }
            } else if (kind === 'orbit' && body.tide > .005 && (!old || body.travel >= me.score.stride)) {
                if (!target || body.travel > target.travel) target = body
            }
        }

        if (target && (kind === 'merger' || now >= (kind === 'pass' ? me.nextAccent : me.nextNote))) {
            me.ring(target, kind);
            target.travel = 0;
            me.nextNote = now + (kind === 'orbit' ? .58 : .8);
            if (kind !== 'orbit') me.nextAccent = now + .35
        }

        me.previous = bodies
    }

    /** @summary Shape the harmony with the strongest encounter and move the upper partials with the stars. */
    tune({preset, speed, tide, bodies}) {
        let me       = this,
            now      = me.audio.currentTime,
            score    = OrbitalSynth.scores[preset],
            hole     = bodies.find(b => b.type === 'blackHole'),
            stars    = bodies.filter(b => b.type === 'star'),
            lead     = stars[0] || bodies[0],
            partner  = stars[1] || bodies[1] || lead,
            motion   = speed / (speed + 160),
            swell    = me.swell = Math.sqrt(tide / (tide + .7));

        if (!me.previous || me.score !== score || !bodies.some(b => me.previous.some(old => old.id === b.id))) {
            me.score = score;
            me.previous = null;
            me.note = me.nextNote = me.nextAccent = 0
        }

        me.gain.gain.setTargetAtTime(bodies.length ? .78 : 0, now, .08);
        if (!lead) return;

        let root   = score.root,
            phase  = Math.sin(Math.atan2(lead.y, lead.x)),
            shine  = stars.length ? (.35 + .65 * swell) : 0,
            volume = .052 * swell;

        for (let [i, ratio, level, pan, cents] of [
            [0, 1, hole ? .048 + .056 * swell : 0, me.pan(hole?.x || 0) * .4, -7 + 12 * motion],
            [1, 2, volume, me.pan(lead.x), 3 * motion],
            [2, 3, volume * .74, me.pan(partner.x), -5 * motion],
            [3, 4, shine * (.033 + .022 * phase), me.pan(lead.x), -5 + 4 * phase],
            [4, 6, shine * (.026 - .019 * phase), me.pan(partner.x), 7 - 4 * phase]
        ]) {
            let {osc, level: amp, pan: panner} = me.voices[i];

            if (!me.previous) osc.frequency.setValueAtTime(root * ratio, now);
            osc.detune.setTargetAtTime(cents, now, .2);
            amp.gain.setTargetAtTime(bodies.length > 1 ? level : 0, now, .32);
            panner.pan.setTargetAtTime(pan, now, .12)
        }

        me.strike(bodies, now)
    }
}

customElements.define('orbital-synth', OrbitalSynth);
