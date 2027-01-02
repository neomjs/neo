import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

/**
 * @summary The App-Worker host for one window's slice of the shared solar system desk.
 *
 * Each window transfers its `<canvas>` to the Canvas Worker, registers itself with `DeskCoordinator`, reports its
 * desktop rectangle and device pixel ratio, forwards clicks and keys to its viewport, and marks itself drawn once the
 * Canvas Worker has painted the first frame.
 *
 * @class Neo.examples.worker.solarSystem.SolarCanvas
 * @extends Neo.app.SharedCanvas
 */
class SolarCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.solarSystem.SolarCanvas'
         * @protected
         */
        className: 'Neo.examples.worker.solarSystem.SolarCanvas',
        /**
         * @member {String[]} cls=['solar-canvas']
         * @reactive
         */
        cls: ['solar-canvas'],
        /**
         * @member {Object[]} domListeners
         * @reactive
         */
        domListeners: [{
            click: {fn: 'onClick', local: true, bubble: false}
        }],
        /**
         * @member {String} rendererClassName='Neo.examples.worker.solarSystem.canvas.DeskRenderer'
         */
        rendererClassName: 'Neo.examples.worker.solarSystem.canvas.DeskRenderer',
        /**
         * @member {String} rendererImportPath='examples/worker/solarSystem/canvas/DeskRenderer.mjs'
         */
        rendererImportPath: 'examples/worker/solarSystem/canvas/DeskRenderer.mjs',
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'canvas', role: 'img', tabIndex: 0, 'aria-label': 'The solar system on the shared desk. Drag windows apart to reveal outer planets. Click a planet for its distance from Earth and the Sun. Arrow keys move the day, Page keys move a month, Shift and arrows move a year.'}
    }

    /**
     * Triggered after the canvas is ready: registers this window's desk slice and marks it drawn after the first frame.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue);

        let me = this;

        if (value) {
            let {canvasId, windowId} = me;

            me.fire('solarCanvasReady', {canvasId, windowId});

            me.renderer?.whenDrawn?.({canvasId, windowId}).then(drawn => {
                if (!me.isDestroyed && me.isCanvasReady) {
                    me.drawn = Boolean(drawn)
                }
            })
        }
    }

    /**
     * @summary Forwards a click in canvas-local CSS pixels to the viewport, which resolves the desk point.
     * @param {Object} data DOM click data
     */
    onClick(data) {
        let me       = this,
            position = me.getPointerPosition(data);

        if (me.isCanvasReady && position) {
            me.fire('solarPick', {localX: position.x, localY: position.y, windowId: me.windowId})
        }
    }

    /**
     * @summary Reports this window's canvas DOM rectangle, DPR and window id after mount and every resize.
     * @param {Object} [rect]
     * @param {Object} [pointerRect=rect]
     * @returns {Promise<void>}
     */
    async updateSize(rect, pointerRect=rect) {
        await super.updateSize(rect, pointerRect);

        let me = this;

        if (!me.isDestroyed && me.isCanvasReady && me.canvasRect) {
            me.fire('solarRectChange', {
                canvasRect: me.canvasRect,
                dpr       : Neo.config.devicePixelRatio || 1,
                windowId  : me.windowId
            })
        }
    }
}

export default Neo.setupClass(SolarCanvas);
