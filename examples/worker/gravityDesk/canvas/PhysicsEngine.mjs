import Base from '../../../../src/core/Base.mjs';

/**
 * @summary Integrates the bodies in Gravity Desk in fixed simulation time steps.
 * @class Neo.examples.worker.gravityDesk.canvas.PhysicsEngine
 * @extends Neo.core.Base
 */
class PhysicsEngine extends Base {
    /** @member {Number} capacity=32 Maximum number of masses in the shader's uniform array. */
    static capacity = 32
    /** @member {Number} trailLength=180 */
    static trailLength = 180

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.canvas.PhysicsEngine'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.canvas.PhysicsEngine'
    }

    /**
     * @member {Object[]} bodies
     */
    bodies = []
    /** @member {Number} remainder=0 Fractional steps carried between frames. */
    remainder = 0
    /** @member {Number} ticks=0 */
    ticks = 0

    /**
     * @summary Applies each softened pair force once, with equal and opposite impulses.
     * @param {Number} dt Half step in seconds
     * @protected
     */
    accelerate(dt) {
        let {bodies} = this;

        for (let i = 0; i < bodies.length; i++) {
            let a = bodies[i];

            for (let j = i + 1; j < bodies.length; j++) {
                let b      = bodies[j],
                    dx     = b.x - a.x,
                    dy     = b.y - a.y,
                    r2     = dx * dx + dy * dy + 12 * 12,
                    factor = 1000 * dt / (r2 * Math.sqrt(r2));

                a.vx += dx * factor * b.mass;
                a.vy += dy * factor * b.mass;
                b.vx -= dx * factor * a.mass;
                b.vy -= dy * factor * a.mass
            }
        }
    }

    /**
     * @summary Starts a body with its own six-second ring of world positions.
     * @param {Object} data Position, velocity, type and mass in simulation units
     * @returns {Object|null} The new body, or null at capacity
     */
    addBody({type, mass, x, y, vx, vy}) {
        if (this.bodies.length >= PhysicsEngine.capacity) {
            return null
        }

        let body = {type, mass, x, y, vx, vy, cursor: 0, samples: 0, trail: new Float32Array(PhysicsEngine.trailLength * 2)};

        this.bodies.push(body);
        return body
    }

    /**
     * @summary Velocity Verlet in kick-drift-kick form. Grouping ticks into display frames does
     * not change the integration step, even when the observer changes the time scale.
     * @param {Number} seconds Simulated time to advance
     */
    advance(seconds) {
        let me         = this,
            {bodies}   = me,
            step       = 1 / 240,
            ticks      = me.remainder + seconds / step,
            wholeTicks = Math.floor(ticks + 1e-10);

        // Decimal frame intervals can leave a complete step a few ulps below one.
        me.remainder = Math.max(0, ticks - wholeTicks);

        for (let i = 0; i < wholeTicks; i++) {
            me.accelerate(step / 2);

            for (let body of bodies) {
                body.x += body.vx * step;
                body.y += body.vy * step
            }

            me.mergeCollisions();
            me.accelerate(step / 2);

            if (++me.ticks % 8 === 0) {
                for (let body of bodies) {
                    let {cursor, trail} = body;

                    trail[cursor]     = body.x;
                    trail[cursor + 1] = body.y;
                    body.cursor       = (cursor + 2) % trail.length;
                    body.samples      = Math.min(body.samples + 1, trail.length / 2)
                }
            }
        }
    }

    /**
     * @summary Coalesces overlapping cores at their center of mass, conserving linear momentum.
     * Mergers are inelastic, so the energy invariant only applies between impacts.
     * @protected
     */
    mergeCollisions() {
        let {bodies} = this;

        for (let i = 0; i < bodies.length; i++) {
            let a = bodies[i];

            for (let j = bodies.length - 1; j > i; j--) {
                let b = bodies[j];

                if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 > 12 ** 2) {
                    continue
                }

                let mass = a.mass + b.mass;

                for (let key of ['x', 'y', 'vx', 'vy']) {
                    a[key] = (a[key] * a.mass + b[key] * b.mass) / mass
                }

                if (b.type === 'blackHole' || a.type === 'planet') {
                    a.type = b.type
                }

                a.mass = mass;
                bodies.splice(j, 1)
            }
        }
    }

    /**
     * @summary Seeds near-circular orbits, balances their momentum and runs the opening arc
     * through the same integrator as a visitor's launch so trails are visible on first paint.
     */
    reset() {
        let me = this,
            core;

        me.set({bodies: [], remainder: 0, ticks: 0});
        core = me.addBody({type: 'blackHole', mass: 8000, x: 0, y: 0, vx: 0, vy: 0});

        for (let [radius, angle, type, mass] of [
            [145, 0, 'star',   6],
            [220, 2, 'planet', 1],
            [305, 4, 'star',   9],
            [410, 1, 'planet', 2]
        ]) {
            let speed = Math.sqrt(1000 * core.mass / radius),
                x     = Math.cos(angle),
                y     = Math.sin(angle),
                body  = me.addBody({type, mass, x: x * radius, y: y * radius, vx: -y * speed, vy: x * speed});

            core.vx -= body.vx * mass / core.mass;
            core.vy -= body.vy * mass / core.mass
        }

        me.advance(6)
    }
}

export default Neo.setupClass(PhysicsEngine);
