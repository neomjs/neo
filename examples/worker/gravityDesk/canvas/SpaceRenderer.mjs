import Base              from '../../../../src/canvas/Base.mjs';
import {encodeSceneHash} from '../urlCodec.mjs';
import PhysicsEngine     from './PhysicsEngine.mjs';
import Spacetime         from './Spacetime.mjs';

const hasRaf = typeof requestAnimationFrame === 'function';

/**
 * @summary Runs Gravity Desk on the transferred canvas in the Canvas Worker.
 * @class Neo.examples.worker.gravityDesk.canvas.SpaceRenderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class SpaceRenderer extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.canvas.SpaceRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.canvas.SpaceRenderer',
        /**
         * @member {Object} contextAttributes
         */
        contextAttributes: {alpha: false, antialias: true, depth: false},
        /** @member {String} contextType='webgl2' */
        contextType: 'webgl2',
        /**
         * @member {Object} remote
         * @reactive
         * @protected
         */
        remote: {app: ['configure', 'editBody', 'getStatus', 'reset', 'share', 'updateLaunch']},
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /** @member {Object|null} aim=null */
    aim = null
    /** @member {Neo.examples.worker.gravityDesk.canvas.PhysicsEngine} engine */
    engine = Neo.create(PhysicsEngine)
    /** @member {Number|null} lastFrame=null */
    lastFrame = null
    /** @member {Number} nextFrame=0 Target time for the SharedWorker timer. */
    nextFrame = 0
    /**
     * @member {Object} options
     */
    options = {grid: true, lens: 1, mass: 2, playing: true, speed: 1, type: 'planet'}
    /** @member {Neo.examples.worker.gravityDesk.canvas.Spacetime|null} sky=null */
    sky = null

    /**
     * @summary Caps catch-up after a stalled worker and keeps display time separate from physics time.
     * @param {Number} now Monotonic timestamp in milliseconds
     */
    advanceFrame(now) {
        let me = this;

        if (me.options.playing && me.lastFrame !== null) {
            me.engine.advance(Math.min(now - me.lastFrame, 100) * me.options.speed / 1000)
        }

        me.lastFrame = now
    }

    /**
     * @summary Cancels the single outstanding worker frame and discards the wall-clock origin.
     */
    cancelFrame() {
        let me = this;

        if (me.animationId !== null) {
            hasRaf ? cancelAnimationFrame(me.animationId) : clearTimeout(me.animationId);
            me.animationId = null
        }

        me.set({lastFrame: null, nextFrame: 0})
    }

    /**
     * @summary Retires only the surface still owned by the departing host.
     * @param {Object} [data]
     */
    clearGraph(data) {
        let me = this;

        if (data?.canvasId && data.canvasId !== me.canvasId || data?.windowId && data.windowId !== me.windowId) {
            return
        }

        me.cancelFrame();
        me.sky?.destroy();
        me.set({aim: null, sky: null});
        super.clearGraph(data)
    }

    /**
     * @summary Applies the latest App Worker controls, including edits made while paused.
     * @param {Object} data
     */
    configure({canvasId, windowId, ...options}) {
        let me = this;

        if (options.playing !== undefined && options.playing !== me.options.playing) {
            me.cancelFrame()
        }

        Object.assign(me.options, options);
        me.requestDraw()
    }

    /**
     * @summary Draws the same scene in either context, including when simulation time is stopped.
     */
    draw() {
        let me     = this,
            {sky}  = me,
            light  = me.theme === 'light',
            bodies = me.engine.bodies;

        if (sky) {
            sky.draw({...me.options, aim: me.aim, bodies, light, particles: me.engine.particles})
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
            scale           = Math.min(width, height) / 1000,
            cyan            = light ? '#1b407d' : '#79d7ff',
            gold            = light ? '#a24b11' : '#ffb869';

        context.setTransform(scale, 0, 0, scale, width / 2, height / 2);
        context.fillStyle = light ? '#faf4e6' : '#060912';
        context.fillRect(-width / scale / 2, -height / scale / 2, width / scale, height / scale);
        context.fillStyle = cyan;

        // Two irrational increments distribute the same background stars on each redraw.
        for (let i = 0; i < 900; i++) {
            let x = (i * .754877666 % 1 - .5) * width / scale,
                y = (i * .569840296 % 1 - .5) * height / scale;

            context.globalAlpha = .2 + i % 7 / 10;
            context.fillRect(x, y, 1.5, 1.5)
        }

        if (me.options.grid) {
            let span = Math.hypot(width, height) / scale;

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

        // Decimate the two disks on the fallback path. WebGL draws the entire buffer.
        let {particles} = me.engine;

        if (particles) {
            context.globalAlpha = .55;

            for (let i = 0; i < particles.length; i += 40) {
                context.fillStyle = i < particles.length / 2 ? cyan : gold;
                context.fillRect(particles[i], particles[i + 1], 1.6 / scale, 1.6 / scale)
            }
        }

        for (let {cursor, id, mass, samples, trail, type, x, y} of bodies) {
            let planet = type === 'planet',
                color  = planet ? cyan : gold,
                hole   = type === 'blackHole',
                radius = hole ? 16 + 42 * Math.sqrt(mass / 8000) : (planet ? 11 : 8) + Math.cbrt(mass);

            context.beginPath();
            context.globalAlpha = .7;
            context.strokeStyle = color;
            context.lineWidth   = 1.5 / scale;

            for (let i = samples; i > 0; i--) {
                let index = (cursor + trail.length - 2 * i) % trail.length;

                context.lineTo(trail[index], trail[index + 1])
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

            if (hole && me.options.lens) {
                context.strokeStyle = light ? cyan : '#fff7e7';
                context.beginPath();
                context.arc(x, y, Math.sqrt(me.options.lens * mass), 0, 2 * Math.PI);
                context.stroke()
            }

            context.shadowBlur = 0;

            if (id === me.options.selectedId) {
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
     * @summary Applies an inspector edit even while the simulation is paused.
     * @param {Object} data
     */
    editBody(data) {
        this.engine.editBody(data);
        this.requestDraw()
    }

    /**
     * @summary Transfers only massive-body telemetry to the App Worker.
     * @returns {Object}
     */
    getStatus() {
        let {engine, sky} = this;

        return {
            ...engine.snapshot(),
            capacity : PhysicsEngine.capacity,
            count    : engine.bodies.length,
            mode     : sky ? 'WebGL2' : '2D',
            particles: engine.particles ? PhysicsEngine.particleCount : 0,
            preset   : engine.preset
        }
    }

    /**
     * @summary Binds renderer resources. The host supplies the scene, including links restored at startup.
     */
    onGraphMounted() {
        let me = this;

        me.sky?.destroy();
        me.sky = me.contextType === 'webgl2' ? Neo.create(Spacetime, {gl: me.context}) : null
    }

    /**
     * @summary Suspends scheduling while the host is hidden without changing the play control.
     */
    pause() {
        this.cancelFrame();
        super.pause()
    }

    /**
     * @summary Advances and redraws once per animation frame, using a timer in SharedWorker.
     */
    render() {
        let me = this;

        me.animationId = null;

        if (!me.canRender) {
            return
        }

        me.advanceFrame(performance.now());
        me.draw();

        if (me.options.playing) {
            me.requestDraw()
        }
    }

    /**
     * @summary Coalesces input into the next frame. In a SharedWorker schedule against a
     * 60 Hz clock so the time spent drawing does not accumulate in the timer interval.
     */
    requestDraw() {
        let me = this;

        if (me.canRender && me.animationId === null) {
            if (hasRaf) {
                me.animationId = requestAnimationFrame(me.renderLoop)
            } else {
                let now = performance.now();

                me.nextFrame   = Math.max(now, me.nextFrame + 1000 / 60);
                me.animationId = setTimeout(me.renderLoop, me.nextFrame - now)
            }
        }
    }

    /**
     * @summary Rebuilds the scene from initial conditions or shared positions and velocities.
     * @param {Object} [scene]
     */
    reset({preset, bodies}={}) {
        let me = this;

        me.set({aim: null, lastFrame: null});
        me.engine.reset(preset, bodies);
        me.requestDraw()
    }

    /**
     * @summary Encodes one consistent simulation instant between integration steps.
     * @returns {String}
     */
    share() {
        return encodeSceneHash(this.engine)
    }

    /**
     * @summary Converts a tap or pan to world units. Subtract the initial pan displacement
     * to recover the press position. A tap has no displacement and commits immediately.
     * @param {Object} data The cumulative vector spans one second of initial velocity.
     */
    updateLaunch({deltaX=0, deltaY=0, phase, x, y}) {
        let me   = this,
            size = me.canvasSize;

        if (!size?.width || !size.height) {
            return
        }

        let {options} = me,
            scale     = 1000 / Math.min(size.width, size.height);

        if (phase === 'cancel') {
            me.aim = null
        } else if (phase === 'start' || phase === 'place') {
            if (me.aim || me.engine.bodies.length >= PhysicsEngine.capacity) {
                return
            }

            me.aim = {
                vx: deltaX * scale,
                vy: deltaY * scale,
                x : (x - deltaX - size.width / 2) * scale,
                y : (y - deltaY - size.height / 2) * scale
            }
        } else if (me.aim) {
            me.aim.vx = deltaX * scale;
            me.aim.vy = deltaY * scale
        }

        if (me.aim && (phase === 'end' || phase === 'place')) {
            me.engine.addBody({...me.aim, mass: options.mass, type: options.type});
            me.aim = null
        }

        me.requestDraw()
    }

    /**
     * @summary Redraws on theme or size changes even while paused.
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

        if (canvas) {
            me.contextType = canvas.getContext('webgl2', me.contextAttributes) ? 'webgl2' : '2d'
        }

        super.waitForCanvas(...args)
    }
}

export default Neo.setupClass(SpaceRenderer);
