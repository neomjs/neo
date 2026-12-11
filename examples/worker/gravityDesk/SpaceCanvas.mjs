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
         * Register tap first so a release exactly at the pan threshold reaches the active preview.
         * @member {Object[]} domListeners
         * @reactive
         */
        domListeners: [{
            tap         : {fn: 'onLaunch', local: true, bubble: false, contactCount: 1},
            'pan:start' : {fn: 'onLaunch', local: true, bubble: false},
            'pan:move'  : {fn: 'onLaunch', local: true, bubble: false},
            'pan:end'   : {fn: 'onLaunch', local: true, bubble: false},
            'pan:cancel': {fn: 'onLaunch', local: true, bubble: false}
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
        {tag: 'canvas', 'aria-label': 'Orbital field. Click or tap to place a body at rest. Drag to launch.'}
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
     * @summary A tap has no phase and places a body at rest. A pan sets its velocity.
     * @param {Object} event Canvas-local gesture coordinates and cumulative translation
     */
    onLaunch({contacts, deltaX, deltaY, phase='place', x, y}) {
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
