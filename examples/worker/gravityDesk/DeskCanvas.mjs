import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

/**
 * @summary A full-bleed camera into the desktop simulation.
 * @class Neo.examples.worker.gravityDesk.DeskCanvas
 * @extends Neo.app.SharedCanvas
 */
class DeskCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.DeskCanvas'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.DeskCanvas',
        /**
         * @member {String[]} cls=['gravity-desk-camera']
         * @reactive
         */
        cls: ['gravity-desk-camera'],
        /**
         * @member {Object[]} domListeners
         * @reactive
         */
        domListeners: [{
            'pan:start' : {fn: 'onPan', local: true, bubble: false},
            'pan:move'  : {fn: 'onPan', local: true, bubble: false},
            'pan:end'   : {fn: 'onPan', local: true, bubble: false},
            'pan:cancel': {fn: 'onPan', local: true, bubble: false}
        }],
        /** @member {String} rendererClassName='Neo.examples.worker.gravityDesk.canvas.DeskRenderer' */
        rendererClassName: 'Neo.examples.worker.gravityDesk.canvas.DeskRenderer',
        /** @member {String} rendererImportPath='examples/worker/gravityDesk/canvas/DeskRenderer.mjs' */
        rendererImportPath: 'examples/worker/gravityDesk/canvas/DeskRenderer.mjs',
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'canvas', 'aria-label': 'Shared gravity field'}
    }

    /**
     * @summary Forward motion to a popup whose native position is unavailable.
     * @param {Object} event
     */
    onPan({deltaX, deltaY, gestureId, phase}) {
        this.fire('cameraPan', {deltaX, deltaY, gestureId, phase})
    }

    /**
     * @summary Publishes the measured canvas offset after transfer and on resize.
     * @param {Object} [rect]
     * @param {Object} [pointerRect]
     */
    async updateSize(rect, pointerRect=rect) {
        await super.updateSize(rect, pointerRect);

        let me = this;

        if (!me.isDestroyed && me.isCanvasReady) {
            me.fire('cameraReady')
        }
    }
}

export default Neo.setupClass(DeskCanvas);
