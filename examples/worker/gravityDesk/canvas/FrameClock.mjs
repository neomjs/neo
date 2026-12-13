import Base from '../../../../src/core/Base.mjs';

const hasRaf = typeof requestAnimationFrame === 'function';

/**
 * @summary Grants its owner one frame at a time.
 *
 * A worker with `requestAnimationFrame` uses it. A SharedWorker has none, so the clock falls back to a timer on a
 * 60 Hz grid: the time a frame spends drawing does not accumulate in the interval. Repeated requests before the
 * frame runs coalesce into that one frame.
 *
 * @class Neo.examples.worker.gravityDesk.canvas.FrameClock
 * @extends Neo.core.Base
 */
class FrameClock extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.canvas.FrameClock'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.canvas.FrameClock',
        /**
         * Runs once per granted frame. The clock is free again when it runs, so the frame may request the next one.
         * @member {Function|null} onFrame=null
         */
        onFrame: null
    }

    /**
     * The pending frame, or `null` when none is scheduled.
     * @member {Number|null} animationId=null
     */
    animationId = null
    /**
     * The next slot on the 60 Hz grid while a timer stands in for animation frames.
     * @member {Number} nextFrame=0
     */
    nextFrame = 0
    /**
     * @member {Function} tick=this.runFrame.bind(this)
     * @protected
     */
    tick = this.runFrame.bind(this)

    /**
     * @summary Drops the pending frame and the grid position.
     */
    cancel() {
        let me = this;

        if (me.animationId !== null) {
            hasRaf ? cancelAnimationFrame(me.animationId) : clearTimeout(me.animationId)
        }

        me.animationId = null;
        me.nextFrame   = 0
    }

    /**
     * @summary Cancels the pending frame before the clock goes away.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        this.cancel();
        super.destroy(...args)
    }

    /**
     * @summary Schedules the next frame unless one is already pending.
     */
    request() {
        let me = this,
            now;

        if (me.animationId === null) {
            if (hasRaf) {
                me.animationId = requestAnimationFrame(me.tick)
            } else {
                now            = performance.now();
                me.nextFrame   = Math.max(now, me.nextFrame + 1000 / 60);
                me.animationId = setTimeout(me.tick, me.nextFrame - now)
            }
        }
    }

    /**
     * @summary Frees the clock, then runs the owner's frame.
     * @protected
     */
    runFrame() {
        this.animationId = null;
        this.onFrame?.()
    }
}

export default Neo.setupClass(FrameClock);
