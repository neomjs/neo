import Base from '../../../../src/canvas/Base.mjs';

/**
 * @summary Paints the step counter directly in the Canvas Worker, even while the page
 * cannot update its DOM. The space renderer supplies completed frames, so the meter
 * has no independent animation loop that could run while the simulation is stopped.
 * @class Neo.examples.worker.gravityDesk.canvas.FrameMeter
 * @extends Neo.canvas.Base
 * @singleton
 */
class FrameMeter extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.canvas.FrameMeter'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.canvas.FrameMeter',
        /**
         * @member {Object} remote
         * @reactive
         * @protected
         */
        remote: {app: ['beginFreeze', 'finishFreeze']},
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /** @member {Number} fps=0 */
    fps = 0
    /** @member {Number} frames=0 */
    frames = 0
    /** @member {Number} lastPaint=0 */
    lastPaint = 0
    /** @member {Object[]|null} recording=null */
    recording = null
    /** @member {Number} since=0 */
    since = 0
    /** @member {Number} ticks=0 */
    ticks = 0

    /**
     * @summary Start a bounded recording before dispatching a main-thread stall.
     */
    beginFreeze() {
        this.recording = []
    }

    /**
     * @summary Count only draws and physics steps contained in the guaranteed stall interval.
     * Measure gaps between completed draws with physics progress, including both interval edges.
     * @param {Object} interval Epoch times in milliseconds
     * @returns {Object}
     */
    finishFreeze({start, end}) {
        let frames   = 0,
            lastStep = start,
            maxGap   = 0,
            steps    = 0;

        for (let frame of this.recording || []) {
            if (frame.start >= start && frame.end <= end) {
                frames++;
                steps += frame.steps;

                if (frame.steps > 0) {
                    maxGap   = Math.max(maxGap, frame.end - lastStep);
                    lastStep = frame.end
                }
            }
        }

        this.recording = null;
        return {
            frames,
            steps,
            overlapMs   : Math.max(0, Math.floor(end - start)),
            maxStepGapMs: Math.ceil(Math.max(maxGap, end - lastStep))
        }
    }

    /**
     * @summary Only the space renderer calls this, after a completed draw.
     * @param {Object} frame
     */
    onFrame({start, ticks, steps, playing}) {
        let me          = this,
            {recording} = me,
            now         = performance.now();

        if (recording && recording.length < 600 && playing) {
            recording.push({start: performance.timeOrigin + start, end: performance.timeOrigin + now, steps})
        }

        if (!playing || !me.since || now - me.lastPaint > 1000) {
            me.set({frames: 0, fps: 0, since: now})
        }

        if (playing) {
            me.frames++;

            if (now - me.since >= 500) {
                me.set({frames: 0, fps: Math.round(me.frames * 1000 / (now - me.since)), since: now})
            }
        }

        if (!playing || now - me.lastPaint >= 100) {
            me.set({lastPaint: now, ticks});
            me.render()
        }
    }

    /**
     * @summary Present the last sample in a small, separate transferred canvas.
     */
    render() {
        let me = this;

        if (me.canRender) {
            let {context}       = me,
                {width, height} = me.canvasSize;

            context.clearRect(0, 0, width, height);
            context.fillStyle    = me.theme === 'light' ? '#1b407d' : '#79d7ff';
            context.font         = '13px ui-monospace, monospace';
            context.textAlign    = 'right';
            context.textBaseline = 'middle';
            context.fillText(`${me.fps} fps · ${me.ticks.toLocaleString('en-US')} steps`, width, height / 2, width)
        }
    }

    /**
     * @summary Clear transient frame history on scene replacement or surface departure.
     */
    reset() {
        this.set({fps: 0, frames: 0, lastPaint: 0, recording: null, since: 0, ticks: 0})
    }

    /**
     * @summary Redraw the last sample on resize or theme changes, even while paused.
     */
    updateResources() {
        this.render()
    }

    /**
     * @summary Give the text a device-resolution buffer while retaining CSS pixel coordinates.
     * @param {Object} size
     */
    updateSize(size) {
        let me        = this,
            {context} = me,
            ratio     = Math.min(2, size.devicePixelRatio || 1);

        me.canvasSize = size;
        if (context) {
            context.canvas.width  = Math.max(1, Math.round(size.width * ratio));
            context.canvas.height = Math.max(1, Math.round(size.height * ratio));
            context.setTransform(ratio, 0, 0, ratio, 0, 0);
            me.render()
        }
    }
}

export default Neo.setupClass(FrameMeter);
