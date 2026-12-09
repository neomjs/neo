import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

/**
 * @summary App Worker host for the Spectral & Caustic Analyzer OffscreenCanvas pane.
 *
 * Survives cross-window tear-out via `Neo.dashboard.dock.Workspace` and repaints on every bench change.
 *
 * @class Neo.examples.worker.neonOptics.SpectrumCanvas
 * @extends Neo.app.SharedCanvas
 */
class SpectrumCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.SpectrumCanvas'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.SpectrumCanvas',
        /**
         * @member {String[]} cls=['neon-optics-spectrum-canvas']
         * @reactive
         */
        cls: ['neon-optics-spectrum-canvas'],
        /**
         * @member {String} rendererClassName='Neo.examples.worker.neonOptics.canvas.SpectrumRenderer'
         */
        rendererClassName: 'Neo.examples.worker.neonOptics.canvas.SpectrumRenderer',
        /**
         * @member {String} rendererImportPath='examples/worker/neonOptics/canvas/SpectrumRenderer.mjs'
         */
        rendererImportPath: 'examples/worker/neonOptics/canvas/SpectrumRenderer.mjs'
    }

    /**
     * Cached last snapshot so a freshly popped-out window paints immediately upon canvas ready.
     * @member {Object|null} pendingSnapshot=null
     * @protected
     */
    pendingSnapshot = null

    /**
     * @summary Pushes the cached spectral snapshot once the worker canvas initializes in its window.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue);

        if (value) {
            let me = this,
                drawn;

            if (me.pendingSnapshot) {
                await me.pushSnapshot(me.pendingSnapshot)
            }

            drawn = await me.renderer.whenDrawn({canvasId: me.getCanvasId(), windowId: me.windowId});

            if (!me.isDestroyed && me.isCanvasReady) {
                me.drawn = drawn
            }
        }
    }

    /**
     * @summary Sends traced spectral power bins, angular caustic histogram, and stats to `SpectrumRenderer`.
     * @param {Object} snapshot Spectral trace snapshot payload
     * @returns {Promise<void>|undefined}
     */
    pushSnapshot(snapshot) {
        let me = this;

        me.pendingSnapshot = snapshot;

        if (me.isCanvasReady) {
            return me.renderer.setSnapshot({
                ...snapshot,
                canvasId: me.getCanvasId(),
                windowId: me.windowId
            })
        }
    }
}

export default Neo.setupClass(SpectrumCanvas);
