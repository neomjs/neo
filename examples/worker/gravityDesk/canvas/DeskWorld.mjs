import {deskRoles}   from '../deskRoles.mjs';
import {GRAVITY}     from '../presets.mjs';
import PhysicsEngine from './PhysicsEngine.mjs';

/**
 * @summary Desktop CSS pixels are the world coordinates. Windows constrain only their own
 * masses. The probe and tidal particles continue to move through the gaps between views.
 * @class Neo.examples.worker.gravityDesk.canvas.DeskWorld
 * @extends Neo.examples.worker.gravityDesk.canvas.PhysicsEngine
 */
class DeskWorld extends PhysicsEngine {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.canvas.DeskWorld'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.canvas.DeskWorld'
    }

    /** @member {Object[]} disks Hosts in buffer order, star first when present. */
    disks = []
    /** @member {Number} warmStart=0 Index separating stellar tracers from black hole disks. */
    warmStart = 0

    /**
     * @summary Each hole counts all stellar tracers in its own view. Each source reports
     * its nearest opposite, with the closest pair on the main display.
     * @returns {Object}
     */
    measure() {
        let {disks, particles, warmStart} = this,
            stars                         = disks.filter(body => body.type === 'star'),
            byWindow                      = {},
            closest                       = {captured: 0, deflection: null, separation: null, transferred: 0};

        for (let hole of disks) {
            if (!stars.length || hole.type !== 'blackHole') {
                continue
            }

            let {rect, x, y} = hole,
                horizon2     = this.constructor.horizonRadius(hole.mass) ** 2,
                captured     = 0,
                transferred  = 0;

            for (let i = 0; i < warmStart * 4; i += 4) {
                let px = particles[i],
                    py = particles[i + 1];

                if (px >= rect.x && px < rect.x + rect.width && py >= rect.y && py < rect.y + rect.height) {
                    transferred++
                }

                if ((px - x) ** 2 + (py - y) ** 2 < horizon2) {
                    captured++
                }
            }

            for (let star of stars) {
                let separation = Math.hypot(x - star.x, y - star.y),
                    deflection = hole.mass * separation / Math.max(1, separation ** 2),
                    pair       = {captured, deflection, separation, transferred, starName: star.name, holeName: hole.name};

                for (let {host} of [star, hole]) {
                    if (!byWindow[host] || separation < byWindow[host].separation) {
                        byWindow[host] = pair
                    }
                }

                if (closest.separation === null || separation < closest.separation) {
                    closest = pair
                }
            }
        }

        return {...closest, byWindow, particles: particles ? particles.length / 4 : 0}
    }

    /**
     * @summary Overlapping windows retain both anchors. Only the free orbiting probe can be absorbed.
     */
    mergeCollisions() {
        let me       = this,
            {bodies} = me,
            probe    = bodies.find(body => !body.pinned);

        if (probe && bodies.some(body => body.pinned && (body.x - probe.x) ** 2 + (body.y - probe.y) ** 2 <= 144)) {
            me.changeBodies({index: bodies.indexOf(probe), remove: 1})
        }
    }

    /**
     * @summary Reconciles window identities without restarting the simulation on a geometry update.
     * @param {Object[]} views Visible canvas rectangles including their desktop origins
     */
    sync(views) {
        let me              = this,
            {bodies, disks} = me,
            Engine          = me.constructor,
            anchors         = views.filter(view => deskRoles[view.role]?.mass).slice(0, Engine.capacity),
            retained        = bodies.filter(body => (body.pinned || anchors.length < Engine.capacity) &&
                anchors.some(view => view.windowId === body.host));

        me.changeBodies({remove: bodies.length, insert: retained});

        for (let {role, rect, windowId, label} of anchors) {
            let spec = deskRoles[role],
                x    = rect.x + rect.width / 2,
                y    = rect.y + rect.height / 2,
                body = bodies.find(item => item.pinned && item.host === windowId);

            if (body) {
                body.x = x;
                body.y = y
            } else {
                body = me.addBody({name: label || spec.label, type: role, mass: spec.mass, x, y, vx: 0, vy: 0});
                body.host = windowId;
                body.pinned = true
            }

            if (role === 'blackHole') {
                body.rect = rect
            }
        }

        let stars = bodies.filter(body => body.type === 'star'),
            next  = stars.concat(bodies.filter(body => body.type === 'blackHole'));

        // Start one free orbit with the first disk. Opening another host preserves its trajectory.
        if (bodies.length < Engine.capacity && next.length && !next.some(body => disks.includes(body))) {
            let {host, mass, x, y} = next[0],
                probe              = me.addBody({name: 'Probe', type: 'planet', mass: 1, x: x + 130, y, vx: 0, vy: Math.sqrt(GRAVITY * mass / 130)});

            probe.host = host
        }

        if (next.length !== disks.length || next.some((body, i) => body !== disks[i])) {
            me.seedDisks(next, disks);
            me.set({disks: next, warmStart: Engine.diskOffset(stars.length, next.length)})
        }
    }
}

export default Neo.setupClass(DeskWorld);
