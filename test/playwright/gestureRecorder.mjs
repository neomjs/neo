/**
 * @module test/playwright/gestureRecorder
 * @summary Records human touch gestures as contact traces: the frames that
 * `src/ai/client/gestureTrace.mjs` validates and `driveGesture` replays, so a phone session's
 * gestures land as Playwright fixtures.
 *
 * `recordGestures` runs in the page and closes over nothing: Playwright serializes it into an init
 * script, and `fileServer --record-gestures <file>` inlines it into each HTML page it serves.
 */

/**
 * @summary Records every trusted touch sequence in this window, from its first contact until no contact is down.
 *
 * A trace is relative to its target: the innermost element with an app-defined id, else `body`, that held each
 * contact's start target as that contact landed. Its box is measured as the first contact lands, the box a replay
 * measures before its first frame.
 * `t` counts from the first contact on `event.timeStamp`, the clock the recognizers read. Contacts are
 * labelled `A`, `B`, ... in order of arrival, so a trace carries no device identifier or screen geometry.
 *
 * The listeners are passive and capture-phase: recording never changes whether a touch can be cancelled,
 * which a device measurement depends on.
 * @param {Object} [options]
 * @param {String} [options.sink] A same-origin path each finished trace is POSTed to, as JSON.
 * @returns {Object[]} The finished traces, also kept on `globalThis[Symbol.for('neo.gestureTraces')]`.
 */
export function recordGestures({sink} = {}) {
    const key = Symbol.for('neo.gestureTraces');

    if (globalThis[key]) return globalThis[key];

    const traces = [],
          states = {touchcancel: 'cancel', touchend: 'up', touchmove: 'move', touchstart: 'down'},
          label  = index => String.fromCharCode(65 + index % 26) + (index < 26 ? '' : Math.floor(index / 26)),
          round  = value => Math.round(value * 100) / 100;

    let trace = null;

    Object.defineProperty(globalThis, key, {value: traces});

    // Neo ids a node without its own id `neo-vnode-<n>` in creation order, which a later run need not repeat.
    const candidates = node => {
        const list = [];

        for (; node && node !== document.documentElement; node = node.parentElement) {
            if (node === document.body || (node.id && !node.id.startsWith('neo-vnode-'))) {
                list.push({box: node.getBoundingClientRect(), holds: true, node})
            }
        }

        return list
    };

    const finish = () => {
        const {candidates, events} = trace,
              {box, node}          = candidates.find(({holds}) => holds) ?? candidates.at(-1),
              result               = {
                  page  : location.pathname,
                  target: node === document.body ? 'body' : node.id,
                  size  : {width: round(box.width), height: round(box.height)},
                  frames: events.map(({changed, state, t}) => ({
                      t       : round(t),
                      contacts: changed.map(({id, x, y}) => ({id, state, x: round(x - box.left), y: round(y - box.top)}))
                  }))
              };

        trace = null;
        traces.push(result);

        if (sink) {
            fetch(sink, {body: JSON.stringify(result), headers: {'Content-Type': 'application/json'}, method: 'POST'})
                .then(response => {if (!response.ok) throw new Error(`HTTP ${response.status}`)})
                .catch(error => console.warn(`[gesture recorder] trace ${traces.indexOf(result) + 1} stays in the page, unsaved: ${error.message}`))
        }
    };

    const record = event => {
        const state = states[event.type];

        if (!event.isTrusted) return;

        // A sequence already down when recording began is not a gesture of its own: wait for the next first contact.
        if (!trace) {
            if (state !== 'down' || event.touches.length !== event.changedTouches.length) return;

            trace = {candidates: candidates(event.changedTouches[0].target), events: [], labels: new Map(), next: 0, order: new Map(), start: event.timeStamp}
        }

        const changed = [];

        for (const touch of event.changedTouches) {
            if (state === 'down') {
                const index = trace.next++,
                      id    = label(index);

                trace.labels.set(touch.identifier, id);
                trace.order.set(id, index);

                // Membership is decided as the contact lands: a node moved before the lift keeps the target it landed in.
                for (const candidate of trace.candidates) {
                    candidate.holds &&= candidate.node.contains(touch.target)
                }
            }

            const id = trace.labels.get(touch.identifier);

            if (id === undefined) continue;

            if (state === 'up' || state === 'cancel') trace.labels.delete(touch.identifier);

            changed.push({id, x: touch.clientX, y: touch.clientY})
        }

        if (changed.length) {
            const t    = event.timeStamp - trace.start,
                  prev = trace.events.at(-1);

            if (state === 'move' && prev?.state === 'move' && round(prev.t) === round(t) &&
                !changed.some(({id}) => prev.changed.some(contact => contact.id === id))) {
                prev.changed.push(...changed);
                prev.changed.sort((a, b) => trace.order.get(a.id) - trace.order.get(b.id))
            } else {
                trace.events.push({changed, state, t})
            }
        }
        if (!event.touches.length) finish()
    };

    for (const type of Object.keys(states)) {
        window.addEventListener(type, record, {capture: true, passive: true})
    }

    return traces
}
