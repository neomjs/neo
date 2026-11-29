import Base from '../../core/Base.mjs';

/**
 * @summary Recognizes continuous pan and terminal swipe from the Main contact owner's normalized frames.
 * @class Neo.main.gesture.Translation
 * @extends Neo.core.Base
 */
class Translation extends Base {
    static config = {
        /**
         * @member {String} className='Neo.main.gesture.Translation'
         * @protected
         */
        className: 'Neo.main.gesture.Translation',
        /** @member {Document|null} doc=null Owns the animation frame clock. */
        doc: null,
        /** @member {Function|null} publish=null Delivers a phase through the contact owner. */
        publish: null,
        /** @member {Neo.main.addon.Gesture|null} settings=null Owns the live translation thresholds. */
        settings: null
    }

    /** @member {WeakMap} #claims */
    #claims = new WeakMap()

    /**
     * @summary Routes an admitted contact sample to its translation recognizer.
     * @param {Object} frame
     */
    track(frame) {
        if (frame.claim.family === 'pan') {
            this.trackPan(frame)
        } else if (frame.claim.family === 'swipe') {
            this.trackSwipe(frame)
        }
    }

    /**
     * @summary Accumulates translation around the current centroid and rebases on contact changes.
     * @param {Object} frame
     */
    trackPan({claim, kind, contacts, changed, elapsed}) {
        let state = this.#claims.get(claim);

        if (kind === 'cancel' || !contacts.length) {
            if (!state) return;

            this.#claims.delete(claim);
            if (state.raf !== null) this.doc.defaultView?.cancelAnimationFrame(state.raf);

            if (state.started) {
                this.publishPan(claim, state, kind === 'cancel' ? 'cancel' : 'end', {
                    changed : changed.flatMap(id => state.ids.has(id) ? [state.ids.get(id)] : []),
                    contacts: [],
                    elapsed : elapsed - state.begin
                })
            }

            return
        }

        const x       = contacts.reduce((total, point) => total + point.x / contacts.length, 0),
              y       = contacts.reduce((total, point) => total + point.y / contacts.length, 0),
              members = new Set(contacts.map(point => point.id));

        if (!state) {
            state = {
                begin  : elapsed, deltaX: 0, deltaY: 0, elapsed, ids: new Map(), members,
                pending: new Set(), raf: null, sentX: 0, sentY: 0, started: false, velocityX: 0, velocityY: 0, x, y
            };
            this.#claims.set(claim, state)
        }

        const sameMembers = members.size === state.members.size && contacts.every(point => state.members.has(point.id)),
              dt          = elapsed - state.elapsed,
              dx          = sameMembers ? x - state.x : 0,
              dy          = sameMembers ? y - state.y : 0;

        Object.assign(state, {
            deltaX   : state.deltaX + dx, deltaY: state.deltaY + dy, elapsed, members,
            velocityX: dt > 0 ? dx / dt : 0, velocityY: dt > 0 ? dy / dt : 0, x, y
        });

        state.contacts = contacts.map(point => {
            if (!state.ids.has(point.id)) state.ids.set(point.id, state.ids.size);
            return {...point, id: state.ids.get(point.id)}
        });

        if (!state.started) {
            if (Math.hypot(state.deltaX, state.deltaY) >= this.settings.panDistance) {
                state.started = this.publishPan(claim, state, 'start', {
                    changed: changed.flatMap(id => state.ids.has(id) ? [state.ids.get(id)] : [])
                })
            }

            return
        }

        changed.forEach(id => {if (state.ids.has(id)) state.pending.add(state.ids.get(id))});

        if (state.raf === null) {
            state.raf = this.doc.defaultView.requestAnimationFrame(() => {
                state.raf = null;
                if (this.isDestroyed || this.#claims.get(claim) !== state) return;

                const changed = [...state.pending];
                state.pending.clear();
                this.publishPan(claim, state, 'move', {changed})
            })
        }
    }

    /**
     * @summary Emits one pan phase, with steps measured from the previous published phase.
     * @param {Object} claim
     * @param {Object} state
     * @param {String} phase
     * @param {Object} change Phase-specific contact data.
     * @returns {Boolean}
     */
    publishPan(claim, state, phase, change) {
        const {begin, contacts, deltaX, deltaY, elapsed, sentX, sentY, velocityX, velocityY, x, y} = state,
              sent                                                                                 = this.publish(claim, `pan:${phase}`, {
                  contacts, deltaX, deltaY, elapsed: elapsed - begin, stepX: deltaX - sentX, stepY: deltaY - sentY,
                  velocityX: Number.isFinite(velocityX) ? velocityX : 0,
                  velocityY: Number.isFinite(velocityY) ? velocityY : 0,
                  x, y, ...change
              });

        if (sent) {
            state.sentX = deltaX;
            state.sentY = deltaY
        }

        return sent
    }

    /**
     * @summary Estimates both velocity components in CSS px/ms at the newest movement sample.
     * Times are normalized before a quadratic least-squares fit. With only two distinct times,
     * or a degenerate quadratic basis, the fit is linear.
     * @param {Object[]} samples Bounded movement history with distinct increasing sample times.
     * @param {Boolean} [fitQuadratic=true] Allows the quadratic term in the fit.
     * @returns {Object|null}
     * @see https://android.googlesource.com/platform/frameworks/native/+/4f463a6b1de9198963dc6aff74154a504ba3f8f6/libs/input/VelocityTracker.cpp
     * @protected
     */
    getSwipeVelocity(samples, fitQuadratic=true) {
        const newest   = samples.at(-1),
              duration = newest.elapsed - samples[0].elapsed,
              times    = samples.map(sample => (sample.elapsed - newest.elapsed) / duration),
              count    = samples.length,
              mean     = times.reduce((sum, time) => sum + time, 0) / count,
              meanSq   = times.reduce((sum, time) => sum + time * time, 0) / count;

        const linear  = times.map(time => time - mean),
              squared = times.map(time => time * time - meanSq),
              energy  = linear.reduce((sum, time) => sum + time * time, 0);

        if (!(energy > 0)) return null;

        // Remove the linear component from the quadratic basis, then recover the slope at t=0.
        const projection      = squared.reduce((sum, time, index) => sum + time * linear[index], 0) / energy,
              curvature       = squared.map((time, index) => time - projection * linear[index]),
              curvatureEnergy = curvature.reduce((sum, time) => sum + time * time, 0),
              useQuadratic    = fitQuadratic && count > 2 && curvatureEnergy > Number.EPSILON;

        let velocityX = 0,
            velocityY = 0;

        samples.forEach((sample, index) => {
            const correction = useQuadratic ? projection * curvature[index] / curvatureEnergy : 0,
                  weight     = (linear[index] / energy - correction) / duration;

            velocityX += weight * (sample.x - newest.x);
            velocityY += weight * (sample.y - newest.y)
        });

        return {velocityX, velocityY}
    }

    /**
     * @summary Reports a single directional swipe at the observed one-contact lift position.
     * The fit uses recent movement, resets after a stop gap, and excludes the lift sample.
     * The lift still supplies the final position and requires recent forward advance.
     * @param {Object} frame
     */
    trackSwipe({claim, kind, contacts, elapsed, lifted=[]}) {
        const {swipeDirectionRatio, swipeDistance, swipeReleaseWindow, swipeRestMs, swipeSampleGapMs, swipeSampleLimit,
               swipeVelocity} = this.settings;

        let state = this.#claims.get(claim);

        if (kind === 'cancel') {
            this.#claims.delete(claim);
            return
        }

        if (contacts.length) {
            if (!state) {
                state = {begin: elapsed, origin: contacts[0], samples: [], single: contacts.length === 1};
                this.#claims.set(claim, state)
            }

            state.single &&= contacts.length === 1;
            if (!state.single) return;

            const newest  = state.samples.at(-1),
                  samples = newest && elapsed - newest.elapsed > swipeSampleGapMs
                      ? []
                      : state.samples.filter(sample => elapsed > sample.elapsed && elapsed - sample.elapsed <= swipeReleaseWindow);

            samples.push({...contacts[0], elapsed});
            state.samples = samples.slice(Math.max(0, samples.length - swipeSampleLimit));
            return
        }

        this.#claims.delete(claim);

        const point = lifted[0];

        if (!state?.single || kind !== 'end' || point?.id !== state.origin.id) return;

        const {samples} = state;

        if (samples.length < 2 || elapsed - samples.at(-1).elapsed > swipeRestMs) return;

        const dx         = point.x - state.origin.x,
              dy         = point.y - state.origin.y,
              horizontal = Math.abs(dx) >= Math.abs(dy),
              main       = horizontal ? dx : dy,
              cross      = horizontal ? dy : dx,
              sign       = Math.sign(main);

        if (Math.abs(main) < swipeDistance || Math.abs(main) < swipeDirectionRatio * Math.abs(cross)) return;

        const axis     = horizontal ? 'x' : 'y';
        let   advanced = sign * samples[0][axis],
              lastMotion = samples[0].elapsed;

        for (const sample of [...samples.slice(1), {...point, elapsed}]) {
            const position = sign * sample[axis],
                  gap      = sample.elapsed - lastMotion;

            if (gap > 0 && position - advanced >= swipeVelocity * gap) {
                advanced   = position;
                lastMotion = sample.elapsed
            }
        }

        if (elapsed - lastMotion > swipeRestMs) return;

        const velocityAxis = horizontal ? 'velocityX' : 'velocityY';
        let   velocity     = this.getSwipeVelocity(samples);

        if (!velocity) return;

        const projectedSpeed = sign * velocity[velocityAxis];

        // A nearly flat forward endpoint can understate movement across the window.
        if (projectedSpeed > 0 && projectedSpeed < swipeVelocity) {
            velocity = this.getSwipeVelocity(samples, false)
        }

        const {velocityX, velocityY} = velocity;

        if (!Number.isFinite(velocityX) || !Number.isFinite(velocityY) || sign * velocity[velocityAxis] < swipeVelocity) return;

        const direction = horizontal ? (main > 0 ? 'right' : 'left') : (main > 0 ? 'down' : 'up');

        this.publish(claim, 'swipe', {changed: [0], contacts: [], direction, elapsed: elapsed - state.begin,
            velocityX, velocityY, x: point.x, y: point.y})
    }
}

export default Neo.setupClass(Translation);
