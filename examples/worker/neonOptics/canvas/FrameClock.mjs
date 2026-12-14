import Base from '../../../../src/core/Base.mjs';

const hasRaf = typeof requestAnimationFrame === 'function' && typeof cancelAnimationFrame === 'function';

/**
 * @summary Grants its owner one animation frame at a time, coalescing repeated redraw requests.
 *
 * Uses `requestAnimationFrame` when available and falls back to a 60 Hz grid timer in SharedWorkers
 * where `requestAnimationFrame` is absent so draw duration never accumulates drift across frames.
 *
 * @class Neo.examples.worker.neonOptics.canvas.FrameClock
 * @extends Neo.core.Base
 */
class FrameClock extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.canvas.FrameClock'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.canvas.FrameClock',
        /**
         * Callback invoked once per granted frame with a high-resolution timestamp. The clock clears
         * its pending handle before invoking `onFrame`, so the callback may safely request the next frame.
         * @member {Function|null} onFrame=null
         */
        onFrame: null
    }

    /**
     * Pending animation frame or timer handle, or `null` when idle.
     * @member {Number|null} animationId=null
     */
    animationId = null
    /**
     * Next target timestamp on the 60 Hz fallback grid when `requestAnimationFrame` is unavailable.
     * @member {Number} nextFrame=0
     * @protected
     */
    nextFrame = 0
    /**
     * Bound frame handler passed directly to `requestAnimationFrame` or `setTimeout`.
     * @member {Function} tick=this.runFrame.bind(this)
     * @protected
     */
    tick = this.runFrame.bind(this)

    /**
     * @summary Cancels any pending frame and resets the 60 Hz fallback grid anchor.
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
     * @summary Cancels any pending frame before destroying this clock.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        this.cancel();
        super.destroy(...args)
    }

    /**
     * @summary Schedules one frame unless a frame is already pending.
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
     * @summary Releases the pending handle and invokes `onFrame` with a high-resolution timestamp.
     * @param {Number} [timestamp]
     * @protected
     */
    runFrame(timestamp) {
        this.animationId = null;
        this.onFrame?.(typeof timestamp === 'number' ? timestamp : performance.now())
    }
}

export default Neo.setupClass(FrameClock);
