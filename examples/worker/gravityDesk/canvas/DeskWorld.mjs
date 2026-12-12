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
    /** @member {Object|null} holeRect=null */
    holeRect = null

    /**
     * @summary Counts stellar particles currently inside the black hole's window and horizon.
     * These instantaneous counts fall again when a particle exits.
     * @returns {Object}
     */
    measure() {
        let {disks, holeRect, particles} = this,
            star                         = disks.find(body => body.type === 'star'),
            hole                         = disks.find(body => body.type === 'blackHole'),
            captured                     = 0,
            deflection                   = null,
            transferred                  = 0,
            separation                   = null;

        if (star && hole) {
            separation = Math.hypot(hole.x - star.x, hole.y - star.y);
            // The same unit-strength thin lens used by Spacetime, sampled at the star.
            deflection = hole.mass * separation / Math.max(1, separation ** 2);

            for (let i = 0; i < particles.length / 2; i += 4) {
                let x = particles[i],
                    y = particles[i + 1];

                if (x >= holeRect.x && x < holeRect.x + holeRect.width && y >= holeRect.y && y < holeRect.y + holeRect.height) {
                    transferred++
                }

                if ((x - hole.x) ** 2 + (y - hole.y) ** 2 < hole.horizon ** 2) {
                    captured++
                }
            }
        }

        return {captured, deflection, separation, transferred, particles: particles ? particles.length / 4 : 0}
    }

    /**
     * @summary Overlapping windows retain both anchors. Only the free orbiting probe can be absorbed.
     */
    mergeCollisions() {
        let me       = this,
            {bodies} = me,
            probe    = bodies.find(body => !body.pinned);

        if (probe && bodies.some(body => body.pinned && (body.x - probe.x) ** 2 + (body.y - probe.y) ** 2 <= 144)) {
            bodies.splice(bodies.indexOf(probe), 1);
            me.energy0 = null
        }
    }

    /**
     * @summary Reconciles window identities without restarting the simulation on a geometry update.
     * @param {Object[]} views Visible canvas rectangles including their desktop origins
     */
    sync(views) {
        let me       = this,
            {disks}  = me,
            anchors  = views.filter(view => deskRoles[view.role]?.mass),
            retained = me.bodies.filter(body => anchors.some(view => view.windowId === body.host));

        me.set({bodies: retained, holeRect: null});

        for (let {role, rect, windowId} of anchors) {
            let spec = deskRoles[role],
                x    = rect.x + rect.width / 2,
                y    = rect.y + rect.height / 2,
                body = retained.find(item => item.pinned && item.host === windowId);

            if (body) {
                body.x = x;
                body.y = y
            } else {
                body = me.addBody({name: spec.label, type: role, mass: spec.mass, x, y, vx: 0, vy: 0});
                body.host = windowId;
                body.pinned = true
            }

            if (role === 'blackHole') {
                body.horizon = 16 + 42 * Math.sqrt(body.mass / 8000);
                me.holeRect = rect
            }
        }

        let next = ['star', 'blackHole'].map(type => retained.find(body => body.type === type)).filter(Boolean);

        // Start one free orbit with the first disk. Opening another host preserves its trajectory.
        if (next.length && !disks.length) {
            let {host, mass, x, y} = next[0],
                probe              = me.addBody({name: 'Probe', type: 'planet', mass: 1, x: x + 130, y, vx: 0, vy: Math.sqrt(GRAVITY * mass / 130)});

            probe.host = host
        }

        if (next.length !== disks.length || next.some((body, i) => body !== disks[i])) {
            me.seedDisks(next, disks);
            me.disks = next
        }

        me.energy0 = null
    }
}

export default Neo.setupClass(DeskWorld);
