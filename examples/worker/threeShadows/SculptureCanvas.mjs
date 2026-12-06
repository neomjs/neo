import SharedCanvas from '../../../src/app/SharedCanvas.mjs'

/**
 * @class Neo.examples.worker.threeShadows.SculptureCanvas
 * @extends Neo.app.SharedCanvas
 * @summary Carries the App Worker's current carving and camera to its Canvas Worker, including on late attachment.
 */
class SculptureCanvas extends SharedCanvas {
    static config = {
        /** @member {String} className='Neo.examples.worker.threeShadows.SculptureCanvas' */
        className: 'Neo.examples.worker.threeShadows.SculptureCanvas',
        /** @member {String} rendererClassName='Neo.examples.worker.threeShadows.Renderer' */
        rendererClassName: 'Neo.examples.worker.threeShadows.Renderer',
        /** @member {String} rendererImportPath='examples/worker/threeShadows/canvas/Renderer.mjs' */
        rendererImportPath: 'examples/worker/threeShadows/canvas/Renderer.mjs'
    }

    /** @param {Object} config */
    construct(config) {
        super.construct(config)
        const pan = {fn: this.onPan, local: true, bubble: false}
        this.addDomListeners({
            'pan:start' : {...pan},
            'pan:move'  : {...pan},
            'pan:end'   : {...pan},
            'pan:cancel': {...pan},
            scope       : this
        })
    }

    /** @summary Restores the latest pose and masks to a newly mounted drawing surface. */
    afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue)
        if (value) {
            if (this.masks) this.showMasks(this.masks)
            if (this.huntPose) {
                this.renderer.setHuntPose({...this.huntPose, canvasId: this.getCanvasId(), windowId: this.windowId})
            } else this.showPose(this.pose || 'orbit', true)
        }
    }

    /** @summary Sends a reconstruction as 21 row masks. */
    async showMasks(masks) {
        this.masks = masks
        this.drawn = false
        if (this.isCanvasReady) {
            const generation = (this.generation = (this.generation || 0) + 1),
                painted      = await this.renderer.setMasks({canvasId: this.getCanvasId(), masks, windowId: this.windowId})
            if (!this.isDestroyed && this.isCanvasReady && this.generation === generation) this.drawn = painted
        }
    }

    /** @summary A free drag takes the camera out of its numbered elevation and interrupts a running tour. */
    onPan({phase, gestureId, deltaX, deltaY}) {
        if (!this.isCanvasReady) return
        if (phase === 'start') {
            this.drag = {gestureId, x: 0, y: 0}
            if (!this.huntPose) this.fire('orbitDrag')
        }
        if (this.drag?.gestureId !== gestureId) return
        if (phase !== 'cancel') {
            const motion = {
                canvasId: this.getCanvasId(),
                dx      : deltaX - this.drag.x,
                dy      : deltaY - this.drag.y,
                windowId: this.windowId
            }
            if (this.huntPose) this.fire('huntTurn', motion)
            else this.renderer.orbitBy(motion)
            this.drag.x = deltaX
            this.drag.y = deltaY
        }
        if (phase === 'end' || phase === 'cancel') this.drag = null
    }

    /** @summary Remembers the camera choice if the transfer of the canvas is still pending. */
    showPose(pose, immediate = false) {
        this.pose = pose
        if (this.isCanvasReady)
            this.renderer.setPose({
                axis    : this.axis || 0,
                canvasId: this.getCanvasId(),
                immediate,
                pose,
                windowId: this.windowId
            })
    }
}

export default Neo.setupClass(SculptureCanvas)
