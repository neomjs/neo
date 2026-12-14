import Base from '../../core/Base.mjs';

/**
 * @summary Recognizes pinch and rotation from the Main contact owner's normalized frames.
 * Scale and rotation follow the claim's two earliest-admitted contacts, while the focal point `x`/`y`
 * averages every contact. When the pair breaks, a surviving contact can seed a fresh pair, with a new
 * gesture id and contact labels, while keeping its original contact-down time.
 *
 * On WebKit, which is every iOS browser, scale and rotation come from WebKit's own two-finger recognition
 * (`gesturechange`) instead of the contact vectors. The contacts still drive the lifecycle and the focal point.
 *
 * Elsewhere a pair holds scale 1 and rotation 0 until its span, or the arc its bearing sweeps at the pair's
 * radius, passes the transform slop. A resting pair therefore reports no first-frame jitter, and the sample that
 * passes the boundary carries the whole travel from the pair's first frame.
 * @class Neo.main.gesture.Transform
 * @extends Neo.core.Base
 */
class Transform extends Base {
    static config = {
        /**
         * @member {String} className='Neo.main.gesture.Transform'
         * @protected
         */
        className: 'Neo.main.gesture.Transform',
        /** @member {Document|null} doc=null Owns the animation frame clock. */
        doc: null,
        /** @member {Function|null} publish=null Delivers a phase through the contact owner. */
        publish: null,
        /** @member {Neo.main.addon.Gesture|null} settings=null Live pinch and rotation policy. */
        settings: null
    }

    /** @member {WeakMap} #claims */
    #claims = new WeakMap()
    /** @member {WeakMap} #webKit WebKit's cumulative scale and unwrapped rotation per touch sequence */
    #webKit = new WeakMap()

    /**
     * @summary Tracks one transform on its admitted claim: a `start`, `move` phases coalesced per frame,
     * and one terminal when fewer than two contacts remain or the claim cancels.
     * @param {Object} frame A `contact` frame of the owning `Neo.main.addon.Gesture`.
     */
    track({claim, kind, contacts, changed, elapsed}) {
        const {family} = claim;

        if (family !== 'pinch' && family !== 'rotate') {
            return
        }

        let me     = this,
            cohort = me.#claims.get(claim);

        if (!cohort) {
            if (!contacts.length) return;

            cohort = {down: new Map(), gesture: null};
            me.#claims.set(claim, cohort)
        }

        for (const {id} of contacts) {
            if (!cohort.down.has(id)) cohort.down.set(id, elapsed)
        }

        const {gesture} = cohort;

        if (kind === 'cancel' || contacts.length < 2) {
            if (gesture) {
                me.cancelFrame(gesture);
                cohort.gesture = null;
                me.publish(claim, `${family}:${kind === 'cancel' ? 'cancel' : 'end'}`, {
                    ...gesture.latest,
                    changed : changed.flatMap(id => gesture.ids.has(id) ? [gesture.ids.get(id)] : []),
                    contacts: [],
                    elapsed : elapsed - gesture.startedAt
                })
            }

            if (kind === 'cancel' || !contacts.length) {
                me.#claims.delete(claim)
            } else {
                for (const id of cohort.down.keys()) {
                    if (!contacts.some(contact => contact.id === id)) cohort.down.delete(id)
                }
            }

            return
        }

        const ordered  = [...contacts].sort((left, right) => left.id - right.id),
              members  = ordered.map(({id}) => id),
              [a, b]   = ordered,
              dx       = b.x - a.x,
              dy       = b.y - a.y,
              distance = Math.hypot(dx, dy),
              angle    = Math.atan2(dy, dx),
              // Close contacts have no stable bearing. A new valid vector becomes the baseline.
              basis    = Number.isFinite(distance) && distance >= 0.01 ? {angle, distance, members} : null;

        if (!gesture && !basis) {
            return
        }

        const current = gesture ?? {
            basis     : null,
            ids       : new Map(),
            pending   : new Set(),
            raf       : null,
            recognized: false,
            rotation  : 0,
            scale     : 1,
            startedAt : Math.min(cohort.down.get(a.id), cohort.down.get(b.id)),
            webKit    : me.startWebKit(claim.sequence)
        };

        if (current.webKit) {
            me.applyWebKit(current, me.#webKit.get(claim.sequence));
            current.basis = basis
        } else if (!basis) {
            // Close contacts have no stable bearing. The next valid vector becomes the reference.
            current.basis = null
        } else if (!current.basis || current.basis.members.length !== members.length ||
            !members.every((id, index) => current.basis.members[index] === id)) {
            current.basis = basis
        } else if (current.recognized || me.pastSlop(current.basis, basis)) {
            const scale = current.scale * (distance / current.basis.distance),
                  delta = (angle - current.basis.angle) * 180 / Math.PI;

            current.recognized = true;

            if (Number.isFinite(scale) && scale > 0) current.scale = scale;
            current.rotation += delta > 180 ? delta - 360 : delta < -180 ? delta + 360 : delta;
            current.basis     = basis
        }

        // Inside the slop the pair keeps its first reference and its values: a drift that only accumulates across
        // samples still crosses the boundary, and the sample that crosses it carries the whole travel at once.

        const mapped = ordered.map(point => {
            if (!current.ids.has(point.id)) current.ids.set(point.id, current.ids.size);

            return {...point, id: current.ids.get(point.id)}
        });

        current.latest = {
            contacts: mapped,
            elapsed : elapsed - current.startedAt,
            x       : mapped.reduce((total, point) => total + point.x / mapped.length, 0),
            y       : mapped.reduce((total, point) => total + point.y / mapped.length, 0),
            ...(family === 'pinch' ? {scale: current.scale} : {rotation: current.rotation})
        };

        const labels = changed.flatMap(id => current.ids.has(id) ? [current.ids.get(id)] : []);

        if (!gesture) {
            if (me.publish(claim, `${family}:start`, {...current.latest, changed: labels})) {
                cohort.gesture = current
            }
        } else {
            labels.forEach(id => current.pending.add(id));
            me.queueFrame(claim, current)
        }
    }

    /**
     * @summary Takes WebKit's two-finger recognition for a touch sequence and moves the transforms the sequence owns.
     * `rotation` arrives cumulative and is unwrapped across ±180°. A gesture that starts under a live transform
     * continues from that transform's values.
     * @param {Object}       sequence The Gesture addon's touch sequence of the same trust
     * @param {GestureEvent} event    A `gesturestart`, `gesturechange` or `gestureend`
     */
    trackWebKit(sequence, {rotation, scale, type}) {
        let me     = this,
            values = me.#webKit.get(sequence);

        if (type === 'gestureend') {
            me.#webKit.delete(sequence);
            return
        }

        if (type === 'gesturestart' || !values) {
            values = {raw: 0, rotation: 0, scale: 1};
            me.#webKit.set(sequence, values)
        }

        if (type === 'gesturechange') {
            let delta = rotation - values.raw;

            values.raw       = rotation;
            values.rotation += delta > 180 ? delta - 360 : delta < -180 ? delta + 360 : delta;

            if (Number.isFinite(scale) && scale > 0) values.scale = scale
        }

        for (const family of ['pinch', 'rotate']) {
            let claim   = sequence.claims.get(family),
                gesture = claim && me.#claims.get(claim)?.gesture;

            if (gesture) {
                if (type === 'gesturestart' || !gesture.webKit) {
                    gesture.webKit = {rotationOffset: gesture.rotation, scaleFactor: gesture.scale}
                }

                me.applyWebKit(gesture, values);
                gesture.latest = {...gesture.latest, ...(family === 'pinch' ? {scale: gesture.scale} : {rotation: gesture.rotation})};
                me.queueFrame(claim, gesture)
            }
        }
    }

    /**
     * @summary The WebKit mapping a new transform starts with, or `null` where the contact vectors drive it.
     * A trusted touch on a WebKit document holds its scale and rotation until WebKit's values arrive, rather than
     * reading contact jitter. A replayed touch there gets no WebKit values, so it keeps the contact vectors.
     * @param {Object} sequence
     * @returns {Object|null}
     * @protected
     */
    startWebKit(sequence) {
        let values = this.#webKit.get(sequence);

        if (values) {
            return {rotationOffset: -values.rotation, scaleFactor: 1 / values.scale}
        }

        return sequence.trusted && sequence.pointerType === 'touch' && 'GestureEvent' in this.doc.defaultView
            ? {rotationOffset: 0, scaleFactor: 1}
            : null
    }

    /**
     * @summary Maps WebKit's latest values onto a transform through the offsets it started with.
     * @param {Object} gesture
     * @param {Object} [values] WebKit's values for the gesture's sequence, none before its `gesturestart`
     * @protected
     */
    applyWebKit(gesture, values) {
        if (values) {
            gesture.rotation = values.rotation + gesture.webKit.rotationOffset;
            gesture.scale    = values.scale    * gesture.webKit.scaleFactor
        }
    }

    /**
     * @summary Publishes the latest geometry once per frame and holds changed identities across samples.
     * @param {Object} claim
     * @param {Object} gesture
     * @protected
     */
    queueFrame(claim, gesture) {
        if (gesture.raf !== null) return;

        let me = this;

        gesture.raf = me.doc.defaultView.requestAnimationFrame(() => {
            gesture.raf = null;
            if (me.isDestroyed || me.#claims.get(claim)?.gesture !== gesture) return;

            const changed = [...gesture.pending];

            gesture.pending.clear();
            me.publish(claim, `${claim.family}:move`, {...gesture.latest, changed})
        })
    }

    /**
     * @summary Prevents a queued motion frame from crossing the terminal of its gesture.
     * @param {Object} gesture
     * @protected
     */
    cancelFrame(gesture) {
        if (gesture.raf !== null) {
            this.doc.defaultView.cancelAnimationFrame(gesture.raf);
            gesture.raf = null
        }
    }

    /**
     * @summary Whether a pair passed the transform slop: its span changed, or its bearing swept an arc at the
     * pair's radius, by more than `Gesture.transformDistance` in CSS px.
     * @param {Object} reference The pair's `{angle, distance}` at its first frame, or at its last rebase
     * @param {Object} sample    The frame's `{angle, distance}`
     * @returns {Boolean}
     * @protected
     */
    pastSlop(reference, {angle, distance}) {
        let swept = angle - reference.angle;

        if (swept > Math.PI) swept -= 2 * Math.PI;
        else if (swept < -Math.PI) swept += 2 * Math.PI;

        let slop = this.settings.transformDistance;

        return Math.abs(distance - reference.distance) > slop ||
            Math.abs(swept) * reference.distance / 2 > slop
    }
}

export default Neo.setupClass(Transform);
