import Base                        from '../../../../src/canvas/Base.mjs';
import PhysicsEngine               from './PhysicsEngine.mjs';
import Spacetime                   from './Spacetime.mjs';
import {traceOrbit, trailCapacity} from './trail.mjs';

/**
 * @summary One transferred canvas, its camera and its rendering resources. A desk surface
 * borrows the shared simulation. The single-window renderer owns its own clock and engine.
 * @class Neo.examples.worker.gravityDesk.canvas.SpaceSurface
 * @extends Neo.canvas.Base
 */
class SpaceSurface extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.canvas.SpaceSurface'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.canvas.SpaceSurface',
        /**
         * Desktop center and world units per pixel.
         * @member {Object|null} camera_=null
         * @reactive
         */
        camera_: null,
        /**
         * @member {Object} contextAttributes
         */
        contextAttributes: {alpha: false, antialias: true, depth: false},
        /** @member {String} contextType='webgl2' */
        contextType: 'webgl2',
        /**
         * Draws the spacetime grid.
         * @member {Boolean} grid_=true
         * @reactive
         */
        grid_: true,
        /**
         * Strength of the lensing ring around a black hole. `0` hides it.
         * @member {Number} lens_=1
         * @reactive
         */
        lens_: 1,
        /**
         * The body the inspector selected, outlined on the surface.
         * @member {Number|String|null} selectedId_=null
         * @reactive
         */
        selectedId_: null
    }

    /** @member {Object|null} desk=null Owner of a shared simulation. */
    desk = null
    /** @member {Neo.examples.worker.gravityDesk.canvas.PhysicsEngine|null} engine=null */
    engine = null
    /** @member {Float32Array|null} path=null Scratch space for the 2D fallback. */
    path = null
    /** @member {Neo.examples.worker.gravityDesk.canvas.Spacetime|null} sky=null */
    sky = null

    /**
     * @summary First warm tracer in the shared buffer. A lone black hole owns the first disk.
     * @returns {Number}
     */
    get warmStart() {
        let {engine} = this;

        return engine.warmStart ?? engine.constructor.particleCount / 2
    }

    /**
     * Triggered after the `camera` config got changed
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetCamera(value, oldValue) {
        this.requestDraw()
    }

    /**
     * Triggered after the `grid` config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetGrid(value, oldValue) {
        this.requestDraw()
    }

    /**
     * Triggered after the `lens` config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetLens(value, oldValue) {
        this.requestDraw()
    }

    /**
     * Triggered after the `selectedId` config got changed
     * @param {Number|String|null} value
     * @param {Number|String|null} oldValue
     * @protected
     */
    afterSetSelectedId(value, oldValue) {
        this.requestDraw()
    }

    /**
     * @summary Releases only this binding. The Canvas Worker also calls this hook when a
     * popup disappears before its App Worker can send a final message.
     * @param {Object} [data]
     */
    clearGraph(data) {
        let me         = this,
            {canvasId} = me;

        super.clearGraph(data);

        if (canvasId && !me.canvasId) {
            me.sky?.destroy();
            me.sky = null;
            me.desk?.releaseSurface(canvasId, me)
        }
    }

    /**
     * @summary Draws the same scene in either context, including when simulation time is stopped.
     */
    draw() {
        let me     = this,
            sky    = me.desk?.sky ?? me.sky,
            light  = me.theme === 'light',
            bodies = me.engine.bodies;

        if (sky) {
            sky.draw({
                aim       : me.aim,
                bodies,
                camera    : me.camera,
                grid      : me.grid,
                lens      : me.lens,
                light,
                particles : me.engine.particles,
                selectedId: me.selectedId,
                target    : me.desk ? me.context : null,
                warmStart : me.warmStart
            })
        } else {
            me.drawChart(bodies, light)
        }
    }

    /**
     * @summary Draws a simplified chart on hosts without WebGL2, keeping the orbits and launcher live.
     * @param {Object[]} bodies
     * @param {Boolean} light
     */
    drawChart(bodies, light) {
        let me              = this,
            {aim, context}  = me,
            {height, width} = context.canvas,
            {x: cx, y: cy}  = me.camera || {x: 0, y: 0},
            scale           = me.camera ? 1 / me.camera.pixel : Math.min(width, height) / 1000,
            cyan            = light ? '#1b407d' : '#79d7ff',
            gold            = light ? '#a24b11' : '#ffb869';

        context.setTransform(scale, 0, 0, scale, width / 2, height / 2);
        context.globalAlpha = 1;
        context.fillStyle   = light ? '#faf4e6' : '#060912';
        context.fillRect(-width / scale / 2, -height / scale / 2, width / scale, height / scale);
        context.fillStyle = cyan;

        context.translate(-cx, -cy);

        // Anchor the backdrop to the same desktop grid as the bodies, including negative origins.
        let left = cx - width / scale / 2,
            top  = cy - height / scale / 2;

        for (let x = Math.floor(left / 32) * 32; x < cx * 2 - left; x += 32) {
            for (let y = Math.floor(top / 32) * 32; y < cy * 2 - top; y += 32) {
                let seed = Math.imul(x, 73856093) ^ Math.imul(y, 19349663);

                context.globalAlpha = .2 + (seed >>> 25) / 200;
                context.fillRect(x + (seed >>> 8 & 31), y + (seed >>> 15 & 31), 1.5, 1.5)
            }
        }

        if (me.grid) {
            let span = Math.hypot(width, height) / scale + Math.hypot(cx, cy) * 2;

            context.save();
            context.scale(1, .64);
            context.rotate(-.35);
            context.beginPath();
            context.globalAlpha = .14;
            context.strokeStyle = cyan;
            context.lineWidth   = 1 / scale;

            for (let i = -Math.floor(span / 81) * 81; i <= span; i += 81) {
                context.moveTo(-span, i);
                context.lineTo(span, i);
                context.moveTo(i, -span);
                context.lineTo(i, span)
            }

            context.stroke();
            context.restore()
        }

        // Decimate the disks on the fallback path. WebGL draws the entire buffer.
        let {particles} = me.engine;

        if (particles) {
            let warmStart = me.warmStart * 4;

            context.globalAlpha = .55;

            for (let i = 0; i < particles.length; i += 40) {
                context.fillStyle = i < warmStart ? cyan : gold;
                context.fillRect(particles[i], particles[i + 1], 1.6 / scale, 1.6 / scale)
            }
        }

        let path = me.path ??= new Float32Array(trailCapacity * 3);

        context.lineJoin = 'round';

        for (let body of bodies) {
            let {id, mass, type, x, y} = body,
                count                  = traceOrbit(body, path),
                planet                 = type === 'planet',
                color                  = planet ? cyan : gold,
                hole                   = type === 'blackHole',
                radius                 = hole ? PhysicsEngine.horizonRadius(mass) : (planet ? 11 : 8) + Math.cbrt(mass);

            context.beginPath();
            context.globalAlpha = .7;
            context.strokeStyle = color;
            context.lineWidth   = 1.5 / scale;

            for (let i = 0; i < count * 3; i += 3) {
                context.lineTo(path[i], path[i + 1])
            }

            context.stroke();
            context.globalAlpha = 1;
            context.shadowColor = color;
            context.shadowBlur  = planet ? 7 : 16;

            if (hole) {
                context.fillStyle = light ? '#192340' : '#05060b';
                context.beginPath();
                context.ellipse(x, y, radius * 2.5, radius * .45, -.24, 0, 2 * Math.PI);
                context.stroke()
            } else {
                let surface = context.createRadialGradient(x - radius * .38, y - radius * .38, 0, x, y, radius);

                surface.addColorStop(0, planet ? '#ddfbff' : '#fff6d2');
                surface.addColorStop(.45, color);
                surface.addColorStop(1, planet ? '#112a50' : '#e97128');
                context.fillStyle = surface
            }

            context.beginPath();
            context.arc(x, y, radius, 0, 2 * Math.PI);
            context.fill();
            context.stroke();

            if (hole && me.lens) {
                context.strokeStyle = light ? cyan : '#fff7e7';
                context.beginPath();
                context.arc(x, y, Math.sqrt(me.lens * mass), 0, 2 * Math.PI);
                context.stroke()
            }

            context.shadowBlur = 0;

            if (id === me.selectedId) {
                context.strokeStyle = light ? '#192340' : '#fff7e7';
                context.beginPath();
                context.arc(x, y, radius + 8 / scale, 0, 2 * Math.PI);
                context.stroke()
            }
        }

        if (aim) {
            let {x, y, vx, vy} = aim,
                angle          = Math.atan2(vy, vx);

            context.strokeStyle = cyan;
            context.beginPath();
            context.arc(x, y, 8 / scale, 0, 2 * Math.PI);
            context.moveTo(x, y);
            context.lineTo(x + vx, y + vy);

            for (let offset of [-.45, .45]) {
                context.moveTo(x + vx, y + vy);
                context.lineTo(x + vx - 14 * Math.cos(angle + offset) / scale, y + vy - 14 * Math.sin(angle + offset) / scale)
            }

            context.stroke()
        }
    }

    /**
     * @summary Binds renderer resources. The host supplies the scene, including links restored at startup.
     */
    onGraphMounted() {
        let me = this;

        me.sky?.destroy();
        me.sky = me.contextType === 'webgl2' ? Neo.create(Spacetime, {gl: me.context}) : null;
        me.requestDraw()
    }

    /**
     * @summary Asks for the next frame. A desk surface shares the desk's clock: the desk advances the world once
     * and draws every window from that one instant.
     */
    requestDraw() {
        this.desk?.requestDraw()
    }

    /**
     * @summary Redraws on a theme or size change, even while the simulation is paused.
     */
    updateResources() {
        this.requestDraw()
    }

    /**
     * @summary Tries the actual transferred surface before the base class binds its context.
     * A failed WebGL request leaves the canvas free to accept a 2D context.
     * @param {...*} args Canvas identity and generation checks forwarded to the base
     */
    waitForCanvas(...args) {
        let me     = this,
            canvas = Neo.currentWorker.canvasWindowMap[me.canvasId]?.[me.windowId];

        if (canvas && !me.desk) {
            me.contextType = canvas.getContext('webgl2', me.contextAttributes) ? 'webgl2' : '2d'
        }

        super.waitForCanvas(...args)
    }
}

export default Neo.setupClass(SpaceSurface);
