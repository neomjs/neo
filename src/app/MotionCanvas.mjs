import SharedCanvas from './SharedCanvas.mjs';

/**
 * @summary A shared canvas whose renderer follows the motion duration on its own canvas element.
 * @class Neo.app.MotionCanvas
 * @extends Neo.app.SharedCanvas
 */
class MotionCanvas extends SharedCanvas {
    static config = {
        /** @member {String} className='Neo.app.MotionCanvas' */
        className: 'Neo.app.MotionCanvas',
        /**
         * Stays still until the current host reads a positive duration.
         * @member {Boolean} still_=true
         * @reactive
         */
        still_: true
    }

    /** @member {Number} motionRead=0 The latest motion-token read for this host. */
    motionRead = 0

    /**
     * @summary Observes OS motion changes delivered to the App Worker.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        Neo.currentWorker.on('neoConfigChange', this.onMotionPreferenceChange, this)
    }

    /**
     * @summary Checks the duration for each new renderer graph.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue);
        value && this.readMotion()
    }

    /**
     * @summary Reads on mount and restores stillness when the host leaves the DOM.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        let me = this;

        if (value) {
            me.readMotion()
        } else {
            me.motionRead++;
            me.still = true
        }

        return super.afterSetMounted(value, oldValue)
    }

    /**
     * @summary Reads from the destination window when a mounted canvas moves.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        if (oldValue) {
            this.still = true;
            this.readMotion()
        }
    }

    /**
     * @summary Releases this host's worker listener.
     * @param {...*} args
     */
    destroy(...args) {
        Neo.currentWorker.un('neoConfigChange', this.onMotionPreferenceChange, this);
        super.destroy(...args)
    }

    /**
     * @summary A preference change invalidates the computed token in each mounted host's own window.
     * @param {Object} config Changed worker configuration.
     * @protected
     */
    onMotionPreferenceChange(config) {
        if ('prefersReducedMotion' in config) return this.readMotion()
    }

    /**
     * @summary Refreshes the host's CSS duration when the window returns.
     * @param {Object} data
     * @protected
     */
    onWindowVisibility(data) {
        super.onWindowVisibility(data);
        !data.hidden && this.readMotion()
    }

    /**
     * @summary Applies the latest mounted read of `--neo-duration-base`. Missing or unreadable durations keep the
     * renderer still. Reads from a departed window or graph cannot update its successor.
     * @returns {Promise<void>}
     */
    async readMotion() {
        let me = this;

        if (!me.mounted || me.isDestroyed) return;

        let read       = ++me.motionRead,
            graph      = me.rendererGraph,
            {windowId} = me,
            duration, styles;

        try {
            styles   = await Neo.main.DomAccess.getComputedStyle({id: me.id, style: '--neo-duration-base', windowId});
            duration = parseFloat(styles?.['--neo-duration-base'])
        } catch {}

        if (read === me.motionRead && me.mounted && !me.isDestroyed && me.windowId === windowId && me.rendererGraph === graph) {
            me.still = !(duration > 0)
        }
    }
}

export default Neo.setupClass(MotionCanvas);
