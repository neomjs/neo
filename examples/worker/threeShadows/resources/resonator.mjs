/**
 * @module ThreeShadows.resonator
 * @summary The studio's window-local Web Audio sink. A trusted button press starts the instrument. The App
 * Worker publishes only fit and exposure count. A single audio graph follows its stable control through DOM
 * updates and is closed on leaving the game, hiding the page, or explicitly switching sound off.
 */
let instrument;

function label(button, enabled) {
    button.setAttribute('aria-pressed', String(enabled));
    button.setAttribute('aria-label', enabled ? 'Sound on' : 'Sound off');
    button.dataset.audible = String(enabled);
}

// The audio sink owns both ARIA attributes, including each newly mounted toggle's initial state.
new MutationObserver(records => {
    for (let record of records) {
        for (let node of record.addedNodes) {
            if (node.nodeType !== 1) {
                continue
            }
            let button = node.matches('[data-shadow-audio]') ? node : node.querySelector('[data-shadow-audio]');
            if (button && !button.hasAttribute('aria-pressed')) {
                label(button, !!instrument && instrument.id === button.id)
            }
        }
    }
}).observe(document.documentElement, {subtree: true, childList: true});

function silence() {
    if (!instrument) {
        return
    }
    let {audio, button, observer} = instrument;
    instrument = null;
    observer.disconnect();
    label(button, false);
    if (audio.state !== 'closed') {
        audio.close().catch(() => {})
    }
}

/**
 * @summary The two beating pitches approach unison as the measured silhouettes coincide.
 * @param {Object} instrument Live Web Audio nodes.
 * @param {Number} percent    Projected overlap from zero to one hundred.
 */
function resonate({audio, notes}, percent) {
    let now = audio.currentTime,
        fit = Math.max(0, Math.min(1, percent / 100));
    notes.forEach(({source, gain}, i) => {
        source.frequency.setTargetAtTime(196 + i * (1 - fit) * 15, now, 0.035);
        gain.gain.cancelScheduledValues(now);
        gain.gain.setTargetAtTime(0.17 + fit * 0.18, now, 0.035);
        gain.gain.setTargetAtTime(0.0001, now + 0.2, 0.15);
    });
}

/**
 * @summary A successful exposure strikes three inharmonic partials with distinct decay times.
 * @param {Object} instrument Live Web Audio nodes.
 * @param {Number} round      Number of locked exposures.
 */
function strike({audio, master}, round) {
    let now  = audio.currentTime,
        root = [196, 246.94, 293.66][Math.min(2, round - 1)];
    for (let [ratio, amplitude, decay] of [
        [1, 0.8, 1.15],
        [2.71, 0.23, 0.64],
        [4.19, 0.13, 0.4]
    ]) {
        let tone = audio.createOscillator(),
            gain = audio.createGain();
        tone.frequency.value = root * ratio;
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(amplitude, now + 0.009);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + decay);
        tone.connect(gain).connect(master);
        tone.start();
        tone.stop(now + decay + 0.02);
        tone.onended = () => {
            tone.disconnect();
            gain.disconnect();
        };
    }
}

function sync() {
    let active = instrument;
    if (!active) {
        return
    }
    let button = document.getElementById(active.id);
    if (!button || !button.isConnected) {
        return silence()
    }
    if (button !== active.button) {
        active.button = button;
        label(button, true)
    }
    let fit   = Number(button.dataset.fit),
        round = Number(button.dataset.round);
    if (round > active.round) {
        strike(active, round)
    }
    if (fit !== active.fit) {
        resonate(active, fit)
    }
    active.fit   = fit;
    active.round = round
}

document.addEventListener('click', async event => {
    let button = event.target.closest?.('[data-shadow-audio]');
    if (!button) {
        return
    }
    if (instrument) {
        return silence()
    }
    try {
        let audio    = new AudioContext(),
            master   = audio.createGain(),
            observer = new MutationObserver(sync),
            active   = (instrument = {
            audio,
            master,
            observer,
            button,
            id   : button.id,
            notes: [],
            round: Number(button.dataset.round)
        });
        master.gain.value = 0.14;
        master.connect(audio.destination);
        for (let i = 0; i < 2; i++) {
            let source = audio.createOscillator(),
                gain   = audio.createGain();
            source.type = 'sine';
            source.frequency.value = 196;
            gain.gain.value = 0;
            source.connect(gain).connect(master);
            source.start();
            active.notes.push({source, gain});
        }
        await audio.resume();
        if (instrument !== active) {
            return
        }
        label(button, true);
        observer.observe(document.body, {
            subtree        : true,
            childList      : true,
            attributes     : true,
            attributeFilter: ['data-fit', 'data-round']
        });
        sync();
    } catch {
        silence();
        button.setAttribute('aria-label', 'Sound unavailable');
        button.dataset.audible = 'unavailable';
    }
});
document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        silence()
    }
});
window.addEventListener('pagehide', silence);
