import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

/**
 * @summary Forwards mouse, pen and touch launches to the Canvas Worker and replays controls
 * when a new surface is ready. Simulation state stays in the worker.
 * @class Neo.examples.worker.gravityDesk.SpaceCanvas
 * @extends Neo.app.SharedCanvas
 */
class SpaceCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.SpaceCanvas'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.SpaceCanvas',
        /**
         * @member {String[]} cls=['gravity-space']
         * @reactive
         */
        cls: ['gravity-space'],
        /**
         * @member {Object[]} domListeners
         */
        domListeners: [{
            'pan:start' : {fn: 'onPan', local: true, bubble: false},
            'pan:move'  : {fn: 'onPan', local: true, bubble: false},
            'pan:end'   : {fn: 'onPan', local: true, bubble: false},
            'pan:cancel': {fn: 'onPan', local: true, bubble: false}
        }],
        /** @member {String} rendererClassName='Neo.examples.worker.gravityDesk.canvas.SpaceRenderer' */
        rendererClassName: 'Neo.examples.worker.gravityDesk.canvas.SpaceRenderer',
        /** @member {String} rendererImportPath='examples/worker/gravityDesk/canvas/SpaceRenderer.mjs' */
        rendererImportPath: 'examples/worker/gravityDesk/canvas/SpaceRenderer.mjs',
        /**
         * @member {Object} settings_
         * @reactive
         */
        settings_: {grid: true, lens: 1, mass: 2, playing: true, speed: 1, type: 'planet'},
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'canvas', 'aria-label': 'Orbital field. Drag in the direction of launch.'}
    }

    /**
     * @summary Applies edits made during startup before reporting occupancy.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     */
    afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue);

        if (value) {
            let me = this;

            me.afterSetSettings(me.settings);
            me.reportStatus()
        }
    }

    /**
     * @summary Sends the complete control state to the current window's surface.
     * @param {Object} value
     */
    afterSetSettings(value) {
        let me = this;

        if (me.isCanvasReady) {
            me.renderer.configure({...value, canvasId: me.getCanvasId(), windowId: me.windowId})
        }
    }

    /**
     * @summary Forwards one local pan sample per message. A second finger cancels the launch.
     * @param {Object} event Canvas-local pan coordinates and cumulative translation
     */
    onPan({contacts, deltaX, deltaY, phase, x, y}) {
        let me = this;

        if (me.isCanvasReady) {
            me.renderer.updateLaunch({
                canvasId: me.getCanvasId(),
                deltaX,
                deltaY,
                phase   : contacts.length > 1 ? 'cancel' : phase,
                windowId: me.windowId,
                x,
                y
            })
        }
    }

    /**
     * @summary Reports mergers and capacity changes without sending body positions to the App Worker.
     */
    async reportStatus() {
        let me                     = this,
            {rendererGraph: graph} = me,
            {canvasId, windowId}   = graph;

        try {
            while (me.rendererGraph === graph) {
                let status = await graph.renderer.getStatus({canvasId, windowId});

                if (me.rendererGraph !== graph) {
                    return
                }

                me.fire('occupancy', status);
                await me.timeout(500)
            }
        } catch (error) {
            if (error !== Neo.isDestroyed && me.rendererGraph === graph && !Neo.currentWorker.isDeparture(error, windowId)) {
                throw error
            }
        }
    }

    /**
     * @summary Restarts the worker's initial system.
     */
    reset() {
        let me = this;

        me.isCanvasReady && me.renderer.reset({canvasId: me.getCanvasId(), windowId: me.windowId})
    }
}

export default Neo.setupClass(SpaceCanvas);
