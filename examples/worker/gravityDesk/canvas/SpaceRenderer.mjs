import {encodeSceneHash} from '../urlCodec.mjs';
import FrameMeter        from './FrameMeter.mjs';
import PhysicsEngine     from './PhysicsEngine.mjs';
import SpaceSurface      from './SpaceSurface.mjs';

const hasRaf = typeof requestAnimationFrame === 'function';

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
        me.aim = null;
        FrameMeter.reset();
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
            capacity    : PhysicsEngine.capacity,
            count       : engine.bodies.length,
            mode        : sky ? 'WebGL2' : '2D',
            particles   : engine.particles ? PhysicsEngine.particleCount : 0,
            preset      : engine.preset,
            sharedCanvas: Neo.currentWorker.isSharedWorker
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

        me.animationId = null;

        if (!me.canRender) {
            return
        }

        let start  = performance.now(),
            before = me.engine.ticks;

        me.advanceFrame(start);
        me.draw();
        FrameMeter.onFrame({start, ticks: me.engine.ticks, steps: me.engine.ticks - before, playing: me.options.playing});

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
        FrameMeter.reset();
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
}

export default Neo.setupClass(SpaceRenderer);
