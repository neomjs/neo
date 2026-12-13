import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

/**
 * @summary App Worker host for the Aether Tunnel Lift/Drag Polar OffscreenCanvas.
 *
 * Streams live aerodynamic telemetry and swept Angle-of-Attack polar points to `PolarRenderer`
 * inside `Neo.worker.Canvas`, repainting on telemetry updates, resizes, and theme switches.
 *
 * @class Neo.examples.worker.aetherTunnel.PolarCanvas
 * @extends Neo.app.SharedCanvas
 */
class PolarCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.aetherTunnel.PolarCanvas'
         * @protected
         */
        className: 'Neo.examples.worker.aetherTunnel.PolarCanvas',
        /**
         * @member {String[]} cls=['aether-polar-canvas']
         * @reactive
         */
        cls: ['aether-polar-canvas'],
        /**
         * @member {String} rendererClassName='Neo.examples.worker.aetherTunnel.canvas.PolarRenderer'
         */
        rendererClassName: 'Neo.examples.worker.aetherTunnel.canvas.PolarRenderer',
        /**
         * @member {String} rendererImportPath='examples/worker/aetherTunnel/canvas/PolarRenderer.mjs'
         */
        rendererImportPath: 'examples/worker/aetherTunnel/canvas/PolarRenderer.mjs',
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'canvas', 'aria-label': 'Aether Tunnel live Lift and Drag polar plot'}
    }

    /**
     * Cached latest telemetry snapshot so the canvas paints immediately once ready.
     * @member {Object|null} pendingSnapshot=null
     * @protected
     */
    pendingSnapshot = null

    /**
     * @summary Pushes the cached polar snapshot once the worker canvas initializes.
     * @param {Boolean} value New value
     * @param {Boolean} oldValue Previous value
     * @protected
     */
    async afterSetIsCanvasReady(value, oldValue) {
        let me = this;

        super.afterSetIsCanvasReady(value, oldValue);

        if (value) {
            if (me.pendingSnapshot) {
                await me.pushSnapshot(me.pendingSnapshot)
            }

            let drawn = await me.renderer.whenDrawn({canvasId: me.getCanvasId(), windowId: me.windowId});

            if (!me.isDestroyed && me.isCanvasReady) {
                me.drawn = drawn;

                if (drawn) {
                    me.vdom['data-drawn'] = 'true';
                    me.update()
                }
            }
        }
    }

    /**
     * @summary Sends live telemetry and swept polar curves to `PolarRenderer`.
     * @param {Object} snapshot Aerodynamic telemetry payload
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

export default Neo.setupClass(PolarCanvas);
