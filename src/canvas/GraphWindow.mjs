import Base from './Base.mjs';

/**
 * @summary One browser window's canvas onto a {@link Neo.canvas.MultiWindowGraphScene}.
 *
 * It holds no scene, no camera and no GPU object. The scene draws its picture, then calls {@link #render} on each of
 * its windows, and this class copies the part of the picture that lies behind its own. Everything else a canvas needs
 * comes from the base class: waiting until it arrives, resting while its window is hidden, leaving with its window.
 *
 * @class Neo.canvas.GraphWindow
 * @extends Neo.canvas.Base
 */
class GraphWindow extends Base {
    static config = {
        /**
         * @member {String} className='Neo.canvas.GraphWindow'
         * @protected
         */
        className: 'Neo.canvas.GraphWindow',
        /**
         * What lies behind this window, in CSS pixels from the picture's top left corner: `{height, width, x, y}`. It
         * may reach beyond the picture, and the canvas stays transparent there.
         * @member {Object|null} part_=null
         * @reactive
         */
        part_: null,
        /**
         * The scene whose picture this window shows.
         * @member {Neo.canvas.MultiWindowGraphScene|null} scene=null
         */
        scene: null
    }

    /**
     * Copies made since the canvas arrived: the witness that a window at rest makes none.
     * @member {Number} copies=0
     */
    copies = 0
    /**
     * The resolvers of {@link #whenDrawn} calls waiting for the first copy.
     * @member {Function[]} drawnWaiters=[]
     * @protected
     */
    drawnWaiters = []

    /**
     * Triggered after the part config got changed: copies the new part, unless the scene owes a frame, which ends with
     * a copy anyway.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetPart(value, oldValue) {
        let me = this;

        me.scene?.animationId || me.render()
    }

    /**
     * @summary The canvas was released or its window has closed: it leaves the scene, which goes on without it.
     * @param {Object} [data]
     * @param {String} [data.canvasId]
     * @param {String} [data.windowId]
     */
    clearGraph(data) {
        let me = this;

        me.matchesGraph(data) && me.scene.removeWindow(me.canvasId)
    }

    /**
     * @summary Answers every open {@link #whenDrawn} with `false` and lets go of the canvas.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.context?.canvas.removeEventListener('contextrestored', me.renderLoop);
        me.drawnWaiters.splice(0).forEach(resolve => resolve(false));

        super.destroy(...args)
    }

    /**
     * @summary The canvas has arrived. A 2D context can get lost too and comes back empty, so it copies again then.
     */
    onGraphMounted() {
        let me = this;

        me.context.canvas.addEventListener('contextrestored', me.renderLoop)
    }

    /**
     * @summary One copy: this window's part of the picture as the scene last drew it, pixel for pixel. Only a picture
     * the GPU could not hold at the windows' pixel ratio is enlarged.
     */
    render() {
        let me = this, {context, part, scene} = me;

        // a lost context has no picture, and the frame after its return copies to every window
        if (!me.canRender || scene.contextLost || !scene.frames) {
            return
        }

        let {canvas}     = context,
            {pixelRatio} = scene.windows,
            drawnRatio   = scene.canvasSize.devicePixelRatio || 1,
            scale        = drawnRatio / pixelRatio,
            height       = Math.max(1, Math.round(part.height * pixelRatio)),
            width        = Math.max(1, Math.round(part.width  * pixelRatio));

        if (canvas.height !== height || canvas.width !== width) {
            // sizing a canvas clears it
            me.updateSize({height, width})
        } else {
            context.clearRect(0, 0, width, height)
        }

        context.imageSmoothingEnabled = scale !== 1;
        context.drawImage(
            scene.canvas,
            Math.round(part.x * drawnRatio), Math.round(part.y * drawnRatio), width * scale, height * scale,
            0, 0, width, height
        );

        me.copies++;
        me.drawnWaiters.splice(0).forEach(resolve => resolve(true))
    }

    /**
     * @summary Answers once this window shows the scene: `true` after its first copy, `false` when it leaves before.
     * @returns {Promise<Boolean>}
     */
    whenDrawn() {
        let me = this;

        return me.copies ? Promise.resolve(true) : new Promise(resolve => me.drawnWaiters.push(resolve))
    }
}

export default Neo.setupClass(GraphWindow);
