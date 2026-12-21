import FrameClock    from '../../FrameClock.mjs';
import FrameMeter    from './FrameMeter.mjs';
import PhysicsEngine from './PhysicsEngine.mjs';
import SceneCodec    from '../SceneCodec.mjs';
import SpaceSurface  from './SpaceSurface.mjs';

/**
 * @summary Runs Gravity Desk on the transferred canvas in the Canvas Worker.
 * @class Neo.examples.worker.gravityDesk.canvas.SpaceRenderer
 * @extends Neo.examples.worker.gravityDesk.canvas.SpaceSurface
 * @singleton
 */
class SpaceRenderer extends SpaceSurface {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.canvas.SpaceRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.canvas.SpaceRenderer',
        /** @member {Class} engineClass Simulation class instantiated for this surface. */
        engineClass: PhysicsEngine,
        /**
         * Mass of the next body the launcher places.
         * @member {Number} mass=2
         */
        mass: 2,
        /**
         * Advances simulation time. Paused, the surface still redraws edits.
         * @member {Boolean} playing_=true
         * @reactive
         */
        playing_: true,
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
        singleton: true,
        /**
         * Simulation seconds per wall-clock second.
         * @member {Number} speed=1
         */
        speed: 1,
        /**
         * Kind of the next body the launcher places: `'planet'`, `'star'` or `'blackHole'`.
         * @member {String} type='planet'
         */
        type: 'planet'
    }

    /** @member {Object|null} aim=null */
    aim = null
    /** @member {Neo.examples.worker.FrameClock|null} clock=null */
    clock = null
    /** @member {Number|null} lastFrame=null */
    lastFrame = null

    /**
     * @summary Creates what this renderer owns: the clock that grants its frames and the engine it advances.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.set({
            clock : Neo.create(FrameClock, {onFrame: me.renderLoop}),
            engine: Neo.create(me.engineClass)
        })
    }

    /**
     * @summary Caps catch-up after a stalled worker and keeps display time separate from physics time.
     * @param {Number} now Monotonic timestamp in milliseconds
     */
    advanceFrame(now) {
        let me = this;

        if (me.playing && me.lastFrame !== null) {
            me.engine.advance(Math.min(now - me.lastFrame, 100) * me.speed / 1000)
        }

        me.lastFrame = now
    }

    /**
     * Triggered after the `playing` config got changed. A pause discards the wall time it spans.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetPlaying(value, oldValue) {
        if (oldValue !== undefined) {
            this.cancelFrame();
            this.requestDraw()
        }
    }

    /**
     * @summary Cancels the single outstanding worker frame and discards the wall-clock origin.
     */
    cancelFrame() {
        this.clock.cancel();
        this.lastFrame = null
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
        me.aim = null;
        FrameMeter.reset();
        super.clearGraph(data)
    }

    /**
     * @summary Applies the latest App Worker controls, including edits made while paused.
     * @param {Object} data
     */
    configure({canvasId, windowId, ...options}) {
        this.set(options)
    }

    /**
     * @summary Destroys the clock and the engine this renderer created, then its surface resources.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        let me = this;

        me.clock.destroy();
        me.engine.destroy();
        super.destroy(...args)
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
     * @summary Reports the bodies and tracer counts without transferring the particle buffer.
     * @returns {Object}
     */
    getStatus() {
        let {chart, engine, sky} = this,
            particles            = engine.particles ? engine.particles.length / 4 : 0;

        return {
            ...engine.snapshot(),
            capacity        : engine.constructor.capacity,
            count           : engine.bodies.length,
            mode            : sky ? 'WebGL2' : '2D',
            particles,
            preset          : engine.preset,
            sharedCanvas    : Neo.currentWorker.isSharedWorker,
            visibleParticles: chart ? Math.ceil(particles / chart.constructor.particleStride) : particles
        }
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

        if (!me.canRender) {
            return
        }

        let start  = performance.now(),
            before = me.engine.ticks;

        me.advanceFrame(start);
        me.draw();
        FrameMeter.onFrame({start, ticks: me.engine.ticks, steps: me.engine.ticks - before, playing: me.playing});

        if (me.playing) {
            me.requestDraw()
        }
    }

    /**
     * @summary Coalesces input into the next frame of this renderer's own clock.
     */
    requestDraw() {
        if (this.canRender) {
            this.clock.request()
        }
    }

    /**
     * @summary Rebuilds the scene from initial conditions or shared positions and velocities.
     * @param {Object} [scene]
     */
    reset({preset, bodies}={}) {
        let me = this;

        me.set({aim: null, lastFrame: null});
        FrameMeter.reset();
        me.engine.reset(preset, bodies);
        me.requestDraw()
    }

    /**
     * @summary Encodes one consistent simulation instant between integration steps.
     * @returns {String}
     */
    share() {
        return SceneCodec.encode(this.engine)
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

        let scale = 1000 / Math.min(size.width, size.height);

        if (phase === 'cancel') {
            me.aim = null
        } else if (phase === 'start' || phase === 'place') {
            if (me.aim || me.engine.bodies.length >= me.engine.constructor.capacity) {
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
            me.engine.addBody({...me.aim, mass: me.mass, type: me.type});
            me.aim = null
        }

        me.requestDraw()
    }
}

export default Neo.setupClass(SpaceRenderer);
