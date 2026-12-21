import Base                                     from '../../../../src/core/Base.mjs';
import {BODY_LIMIT, GRAVITY, MAX_MASS, presets} from '../presets.mjs';

/**
 * @summary Integrates the bodies in Gravity Desk in fixed simulation time steps.
 * @class Neo.examples.worker.gravityDesk.canvas.PhysicsEngine
 * @extends Neo.core.Base
 */
class PhysicsEngine extends Base {
    /** @member {Number} capacity=32 Maximum number of masses in the shader's uniform array. */
    static capacity = BODY_LIMIT
    /** @member {Number} maxTrailSteps=8 Upper bound on subdivisions per orbit sample. */
    static maxTrailSteps = 8
    /** @member {Number} particleCount=10000 */
    static particleCount = 10000
    /** @member {Number} trailLength=360 Six seconds at 60 samples per simulated second. */
    static trailLength = 360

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
    /** @member {Number|null} energy0=null Reference since the last change to the system. */
    energy0 = null
    /** @member {Number} nextId=1 Monotonic across resets to reject stale inspector edits. */
    nextId = 1
    /** @member {Float32Array|null} particles=null Interleaved x, y, vx, vy. */
    particles = null
    /** @member {String} preset='original' */
    preset = 'original'
    /** @member {Number} remainder=0 Fractional steps carried between frames. */
    remainder = 0
    /** @member {Number} softening2=144 Squared Plummer length. */
    softening2 = 144
    /** @member {Number} ticks=0 */
    ticks = 0

    /**
     * @summary Maximum trace points including both endpoints.
     * @returns {Number}
     */
    static get trailCapacity() {
        return this.trailLength * this.maxTrailSteps + 2
    }

    /**
     * @summary Applies each softened pair force once, with equal and opposite impulses.
     * @param {Number} dt Half step in seconds
     * @protected
     */
    accelerate(dt) {
        let {bodies, softening2} = this;

        for (let i = 0; i < bodies.length; i++) {
            let a = bodies[i];

            for (let j = i + 1; j < bodies.length; j++) {
                let b      = bodies[j],
                    dx     = b.x - a.x,
                    dy     = b.y - a.y,
                    r2     = Math.max(1, dx * dx + dy * dy + softening2),
                    factor = GRAVITY * dt / (r2 * Math.sqrt(r2));

                if (!a.pinned) {
                    a.vx += dx * factor * b.mass;
                    a.vy += dy * factor * b.mass
                }

                if (!b.pinned) {
                    b.vx -= dx * factor * a.mass;
                    b.vy -= dy * factor * a.mass
                }
            }
        }
    }

    /**
     * @summary Starts a body with its own bounded ring of world positions.
     * @param {Object} data Position, velocity, type and mass in simulation units
     * @returns {Object|null} The new body, or null at capacity
     */
    addBody({type, mass, name, x, y, vx, vy}) {
        let me = this;

        if (me.bodies.length >= me.constructor.capacity) {
            return null
        }

        let id = me.nextId++;

        while (!name && me.bodies.some(body => body.name === 'Body ' + id)) {
            id = me.nextId++
        }

        let body = {
            id, name: name || 'Body ' + id, type, mass, x, y, vx, vy,
            cursor: 0, samples: 0, trail: new Float32Array(me.constructor.trailLength * 2)
        };

        me.changeBodies({index: me.bodies.length, insert: [body]});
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
            me.energy0 ??= me.snapshot().total;

            me.accelerate(step / 2);

            for (let body of bodies) {
                body.x += body.vx * step;
                body.y += body.vy * step
            }

            me.mergeCollisions();
            me.accelerate(step / 2);

            // Sample the moving sources halfway through each two-tick tracer step.
            if (me.particles && me.ticks % 2 === 0) {
                me.advanceParticles(2 * step)
            }

            if (++me.ticks % 4 === 0) {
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
     * @summary Drift-kick-drift for massless particles. Only the massive bodies source gravity.
     * The interleaved buffer goes straight to WebGL without per-frame packing.
     * @param {Number} dt Simulation seconds
     */
    advanceParticles(dt) {
        let {bodies, particles: p, softening2} = this,
            half                               = dt / 2;

        for (let i = 0; i < p.length; i += 4) {
            let vx = p[i + 2],
                vy = p[i + 3],
                x  = p[i] + half * vx,
                y  = p[i + 1] + half * vy;

            for (let j = 0; j < bodies.length; j++) {
                let b    = bodies[j],
                    dx   = b.x - x,
                    dy   = b.y - y,
                    r2   = dx * dx + dy * dy + softening2,
                    kick = dt * GRAVITY * b.mass / (r2 * Math.sqrt(r2));

                vx += dx * kick;
                vy += dy * kick
            }

            p[i]     = x + half * vx;
            p[i + 1] = y + half * vy;
            p[i + 2] = vx;
            p[i + 3] = vy
        }
    }

    /**
     * @summary Apply a mass edit or splice the live body list in place. Membership and mass
     * changes start a new energy reference on the next integration step.
     * @param {Object} change
     * @param {Number} [change.index=0] First body to change
     * @param {Number} [change.remove=0] Number of bodies to remove
     * @param {Object[]} [change.insert=[]] Bodies to insert at the same index
     * @param {Number} [change.mass] New mass of an existing body
     * @protected
     */
    changeBodies({index=0, remove=0, insert=[], mass}) {
        let me = this;

        if (mass !== undefined) {
            me.bodies[index].mass = mass
        } else {
            me.bodies.splice(index, remove, ...insert)
        }

        me.energy0 = null
    }

    /**
     * @summary Edits by stable identity. A lost selection can never target the next row.
     * @param {Object} data
     */
    editBody({id, mass, remove}) {
        let me       = this,
            {bodies} = me,
            index    = bodies.findIndex(body => body.id === id);

        if (index < 0) {
            return
        }

        if (remove && bodies.length > 1) {
            me.changeBodies({index, remove: 1})
        } else if (!remove && Number.isFinite(mass) && mass >= 1 && mass <= Math.max(MAX_MASS, bodies[index].mass) && mass !== bodies[index].mass) {
            me.changeBodies({index, mass})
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
                this.changeBodies({index: j, remove: 1})
            }
        }
    }

    /**
     * @summary Loads a preset or a shared snapshot. The published figure eight requires
     * Newtonian forces. The other scenes use the original softened field.
     * @param {String} [preset='original']
     * @param {Object[]} [restored]
     */
    reset(preset='original', restored) {
        let me      = this,
            scene   = presets[preset],
            initial = restored === me.bodies ? restored.slice() : restored ?? scene.bodies;

        me.changeBodies({remove: me.bodies.length});
        me.set({particles: null, preset, remainder: 0, softening2: preset === 'eight' ? 0 : 144, ticks: 0});

        if (initial) {
            for (let body of initial) {
                me.addBody(body)
            }
        } else {
            me.seedOrbits()
        }

        if (scene.disks && me.bodies.length) {
            me.seedDisks([me.bodies[0], me.bodies[1] || me.bodies[0]])
        }
    }

    /**
     * @summary Splits the tracer budget evenly, with at most half the budget per host.
     * Adjacent disks share an integer boundary even when the count does not divide evenly.
     * @param {Number} index
     * @param {Number} disks
     * @returns {Number}
     */
    static diskOffset(index, disks) {
        return Math.floor(index * this.particleCount / Math.max(2, disks))
    }

    /**
     * @summary Black hole radius in world units for rendering and tracer counts.
     * @param {Number} mass
     * @returns {Number}
     */
    static horizonRadius(mass) {
        return 16 + 42 * Math.sqrt(mass / 8000)
    }

    /**
     * @summary Seeds circular orbits around the supplied hosts. Preserve as many live
     * positions and velocities as fit when a sibling disk opens or closes.
     * @param {Object[]} hosts
     * @param {Object[]} [previous]
     */
    seedDisks(hosts, previous=[]) {
        let me     = this,
            Engine = me.constructor,
            count  = Engine.diskOffset(hosts.length, hosts.length),
            p      = new Float32Array(count * 4),
            seed   = 23869;

        for (let [disk, host] of hosts.entries()) {
            let offset = Engine.diskOffset(disk, hosts.length),
                size   = Engine.diskOffset(disk + 1, hosts.length) - offset,
                prior  = previous.indexOf(host),
                start  = prior < 0 ? 0 : Engine.diskOffset(prior, previous.length),
                old    = prior < 0 ? 0 : Engine.diskOffset(prior + 1, previous.length) - start,
                last   = -1;

            if (!size) {
                continue
            }

            if (old === size) {
                p.set(me.particles.subarray(start * 4, (start + size) * 4), offset * 4);
                continue
            }

            for (let j = 0; j < size; j++) {
                let i      = offset + j,
                    sample = old ? Math.floor(j * old / size) : -1;

                // Thin an existing disk uniformly, or interleave fresh orbits as it grows.
                if (sample !== last) {
                    let source = (start + sample) * 4;

                    last = sample;
                    p.set(me.particles.subarray(source, source + 4), i * 4);
                    continue
                }

                // Deterministic jitter keeps adjacent samples from forming concentric dotted lines.
                seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;

                let t      = j / size,
                    spread = seed / 4294967296 - .5,
                    angle  = (i % 2) * Math.PI + t * 5.6 + spread * (i % 5 ? 1.2 : 5.6),
                    r      = 42 + t * 154 + (seed % 997 / 997 - .5) * 22,
                    speed  = r * Math.sqrt(GRAVITY * host.mass / (r * r + me.softening2) ** 1.5),
                    cos    = Math.cos(angle),
                    sin    = Math.sin(angle);

                p[4 * i]     = host.x + r * cos;
                p[4 * i + 1] = host.y + r * sin;
                p[4 * i + 2] = host.vx - speed * sin;
                p[4 * i + 3] = host.vy + speed * cos
            }
        }

        me.particles = count ? p : null
    }

    /**
     * @summary Seeds near-circular orbits, balances their momentum and runs the opening arc
     * through the same integrator as a visitor's launch so trails are visible on first paint.
     */
    seedOrbits() {
        let me   = this,
            core = me.addBody({name: 'Core', type: 'blackHole', mass: 8000, x: 0, y: 0, vx: 0, vy: 0});

        if (!core) {
            return
        }

        for (let [radius, angle, type, mass] of [
            [145, 0, 'star',   6],
            [220, 2, 'planet', 1],
            [305, 4, 'star',   9],
            [410, 1, 'planet', 2]
        ]) {
            let speed = Math.sqrt(GRAVITY * core.mass / radius),
                x     = Math.cos(angle),
                y     = Math.sin(angle),
                body  = me.addBody({type, mass, x: x * radius, y: y * radius, vx: -y * speed, vy: x * speed});

            if (!body) {
                break
            }

            core.vx -= body.vx * mass / core.mass;
            core.vy -= body.vy * mass / core.mass
        }

        me.advance(6)
    }

    /**
     * @summary Measures the same potential used by the solver. Each row owns half of each
     * pair's energy. Distance is from the center of the field. Eccentricity is the instantaneous
     * two-body estimate relative to the most massive other body.
     * @returns {Object} Numeric ephemeris and system energy totals in simulation units
     */
    snapshot() {
        let me                   = this,
            {bodies, softening2} = me,
            rows                 = [],
            signal               = {preset: me.preset, speed: 0, tide: 0, bodies: []},
            kinetic              = 0,
            potential            = 0;

        for (let a of bodies) {
            let {id, mass, name, type, x, y, vx, vy} = a,
                speed                                = Math.hypot(vx, vy),
                k                                    = mass * speed * speed / 2,
                u                                    = 0,
                eccentricity                         = null,
                voice                                = {id, type, mass, x: Math.round(x), y: Math.round(y), tide: 0, near: null, closing: false},
                primary;

            for (let b of bodies) {
                if (a !== b) {
                    let r2   = Math.max(1, (x - b.x) ** 2 + (y - b.y) ** 2 + softening2),
                        r    = Math.sqrt(r2),
                        tide = 2 * GRAVITY * b.mass / (r2 * r);

                    u -= GRAVITY * mass * b.mass / (2 * r);

                    // A negative dot product means the separation is shrinking.
                    if (tide > voice.tide) {
                        voice.tide    = tide;
                        voice.near    = b.id;
                        voice.closing = (x - b.x) * (vx - b.vx) + (y - b.y) * (vy - b.vy) < 0
                    }

                    // Pair the strongest tidal gradient with that encounter's relative speed.
                    if (tide > signal.tide) {
                        signal.tide  = tide;
                        signal.speed = Math.hypot(vx - b.vx, vy - b.vy)
                    }

                    if (!primary || b.mass > primary.mass) {
                        primary = b
                    }
                }
            }

            if (primary && !a.pinned) {
                let dx = x - primary.x,
                    dy = y - primary.y,
                    r  = Math.hypot(dx, dy),
                    ux = vx - primary.vx,
                    uy = vy - primary.vy,
                    h  = (dx * uy - dy * ux) / (GRAVITY * (mass + primary.mass));

                if (r) {
                    eccentricity = Math.hypot(uy * h - dx / r, ux * h + dy / r)
                }
            }

            kinetic   += k;
            potential += u;
            signal.bodies.push(voice);
            rows.push({id, name, type, mass, speed, distance: Math.hypot(x, y), eccentricity, kinetic: k, potential: u})
        }

        let total = kinetic + potential;

        return {rows, signal, kinetic, potential, total, drift: me.energy0 ? 100 * (total - me.energy0) / Math.abs(me.energy0) : 0}
    }

    /**
     * @summary Rounds a body's sampled path with quadratic curves between successive midpoints.
     * A stationary window can report the same position many times. Keep the elapsed time for
     * fading, but skip zero-length edges. Only tight turns need extra points.
     * @param {Object} body
     * @param {Float32Array} path Reusable x, y, relative time triples in drawing order
     * @returns {Number} Number of points written, or zero if the body stayed still
     */
    static traceOrbit({cursor, samples, trail, x, y}, path) {
        if (!samples) {
            return 0
        }

        let maxSteps = this.maxTrailSteps,
            index    = (cursor + trail.length - samples * 2) % trail.length,
            cx       = trail[index],
            cy       = trail[index + 1],
            count    = 1;

        path[0] = cx;
        path[1] = cy;
        path[2] = 0;

        for (let i = 1; i <= samples; i++) {
            index = (index + 2) % trail.length;

            let nx = i === samples ? Math.fround(x) : trail[index],
                ny = i === samples ? Math.fround(y) : trail[index + 1];

            if (nx === cx && ny === cy) {
                continue
            }

            let start = (count - 1) * 3,
                ax    = path[start],
                ay    = path[start + 1],
                time  = path[start + 2],
                bx    = (cx + nx) / 2,
                by    = (cy + ny) / 2,
                end   = (i - .5) / samples,
                bend  = Math.hypot(ax + bx - 2 * cx, ay + by - 2 * cy),
                steps = count === 1 ? 1 : Math.min(maxSteps, Math.max(1, Math.ceil(Math.sqrt(bend))));

            // A drag that doubles back has a real turning point. Rounding through it
            // would shorten both passes and make the tangent vanish at the tip.
            let dot = (cx - ax) * (bx - cx) + (cy - ay) * (by - cy);

            if (dot < 0 && dot < -.95 * Math.hypot(cx - ax, cy - ay) * Math.hypot(bx - cx, by - cy)) {
                path[count * 3]     = cx;
                path[count * 3 + 1] = cy;
                path[count * 3 + 2] = (i - 1) / samples;
                count++;
                steps = 1
            }

            for (let k = 1; k <= steps; k++) {
                let t   = k / steps,
                    u   = 1 - t,
                    pos = count * 3;

                path[pos]     = u * u * ax + 2 * u * t * cx + t * t * bx;
                path[pos + 1] = u * u * ay + 2 * u * t * cy + t * t * by;
                path[pos + 2] = time + t * (end - time);

                if (path[pos] !== path[pos - 3] || path[pos + 1] !== path[pos - 2]) {
                    count++
                }
            }

            cx = nx;
            cy = ny
        }

        if (count === 1) {
            return 0
        }

        path[count * 3]     = cx;
        path[count * 3 + 1] = cy;
        path[count * 3 + 2] = 1;
        return count + 1
    }
}

export default Neo.setupClass(PhysicsEngine);
