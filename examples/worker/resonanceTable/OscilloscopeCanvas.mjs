import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

/**
 * @summary App Worker host for the Resonance Table Spectral Oscilloscope `OffscreenCanvas`.
 *
 * Mounts {@link Neo.examples.worker.resonanceTable.canvas.OscilloscopeRenderer} inside
 * `Neo.worker.Canvas`, where it renders 60 fps rolling hydrophone waveforms (`Probe A` / `Probe B`)
 * and a live X-Y Lissajous phase-coherence display without touching the main thread.
 *
 * @class Neo.examples.worker.resonanceTable.OscilloscopeCanvas
 * @extends Neo.app.SharedCanvas
 */
class OscilloscopeCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.resonanceTable.OscilloscopeCanvas'
         * @protected
         */
        className: 'Neo.examples.worker.resonanceTable.OscilloscopeCanvas',
        /**
         * @member {String[]} cls=['resonance-oscilloscope-canvas']
         * @reactive
         */
        cls: ['resonance-oscilloscope-canvas'],
        /**
         * @member {String} rendererClassName='Neo.examples.worker.resonanceTable.canvas.OscilloscopeRenderer'
         */
        rendererClassName: 'Neo.examples.worker.resonanceTable.canvas.OscilloscopeRenderer',
        /**
         * @member {String} rendererImportPath='examples/worker/resonanceTable/canvas/OscilloscopeRenderer.mjs'
         */
        rendererImportPath: 'examples/worker/resonanceTable/canvas/OscilloscopeRenderer.mjs',
        /**
         * @member {Object} _vdom
         */
        _vdom: {
            'aria-label': 'Dual-trace hydrophone oscilloscope and Lissajous phase coherence plot',
            role        : 'img',
            tag         : 'canvas'
        }
    }

    /** @member {Object|null} pendingTelemetry=null */
    pendingTelemetry = null

    /**
     * @summary Replays any cached telemetry once the Canvas Worker `OffscreenCanvas` is ready.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue);

        if (value) {
            let me = this,
                drawn;

            if (me.pendingTelemetry) {
                await me.pushTelemetry(me.pendingTelemetry)
            }

            drawn = await me.renderer.whenDrawn({canvasId: me.getCanvasId(), windowId: me.windowId});

            if (!me.isDestroyed && me.isCanvasReady) {
                me.drawn = drawn
            }
        }
    }

    /**
     * @summary Pushes a telemetry snapshot explicitly to `OscilloscopeRenderer` (used for initial sync/tests).
     * @param {Object} telemetry
     * @returns {Promise<void>|undefined}
     */
    pushTelemetry(telemetry) {
        let me = this;

        me.pendingTelemetry = telemetry;

        if (me.isCanvasReady) {
            return me.renderer.setTelemetry({
                ...telemetry,
                canvasId: me.getCanvasId(),
                windowId: me.windowId
            })
        }
    }
}

export default Neo.setupClass(OscilloscopeCanvas);
