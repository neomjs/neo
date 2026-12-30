import SharedCanvas                            from '../../../src/app/SharedCanvas.mjs';
import {createClusteredScene, createDemoScene} from './demoScene.mjs';

/**
 * @summary The App Worker half of the example: a `Neo.app.SharedCanvas` whose renderer is the example's
 * `Neo.canvas.GraphScene` singleton. It sends the demo scene once the canvas is ready and again whenever
 * `nodeCount` changes, carries `data-drawn` while the canvas shows the latest scene, forwards the pointer so a
 * drag orbits and the wheel zooms, and passes the renderer's stats and context controls through to the page. A click
 * that is no drag focuses the node under it, or ends the focus on empty ground: the node in focus is the state
 * provider's `focused`, which `focused` binds, and the renderer's answer lands in its `inFocus`.
 *
 * @class Neo.examples.component.graphScene.SceneCanvas
 * @extends Neo.app.SharedCanvas
 */
class SceneCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.graphScene.SceneCanvas'
         * @protected
         */
        className: 'Neo.examples.component.graphScene.SceneCanvas',
        /**
         * The node in focus with its neighbours, or `null` for none.
         * @member {Number|null} focused_=null
         * @reactive
         */
        focused_: null,
        /**
         * The number of nodes of the demo scene.
         * @member {Number} nodeCount_=240
         * @reactive
         */
        nodeCount_: 240,
        /**
         * @member {String} rendererClassName='Neo.examples.component.graphScene.Renderer'
         */
        rendererClassName: 'Neo.examples.component.graphScene.Renderer',
        /**
         * @member {String} rendererImportPath='examples/component/graphScene/canvas/Renderer.mjs'
         */
        rendererImportPath: 'examples/component/graphScene/canvas/Renderer.mjs',
        /**
         * Focusable, so a click moves the keyboard focus to the canvas and Escape reaches the page from there.
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'canvas', tabIndex: 0, 'data-neo-secondary-drag': 'true'}
    }

    /**
     * Where the primary button went down, in client pixels: a click farther from it was a drag.
     * @member {Object|null} downAt=null
     * @protected
     */
    downAt = null
    /**
     * Focus calls sent so far; see {@link #sendFocus}.
     * @member {Number} focusesSent=0
     * @protected
     */
    focusesSent = 0
    /**
     * Scenes sent so far; see {@link #drawScene}.
     * @member {Number} scenesSent=0
     * @protected
     */
    scenesSent = 0

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        // mousemove and wheel are not on the main thread's global target list: local listeners, the wheel
        // non-passive so the page does not scroll while the scene zooms
        me.addDomListeners([{
            click     : me.onClick,
            dblclick  : me.onDoubleClick,
            mousedown : me.onMouseDown,
            mouseleave: me.onMouseLeave,
            mousemove : {fn: me.onMouseMove, local: true},
            mouseup   : me.onMouseUp,
            wheel     : {fn: me.onWheel, local: true, passive: false},
            scope     : me
        }])
    }

    /**
     * Triggered after the focused config got changed.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetFocused(value, oldValue) {
        this.isCanvasReady && this.sendFocus()
    }

    /**
     * Triggered after the isCanvasReady config got changed: the first scene goes out here.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue);
        value && this.sendScene()
    }

    /**
     * Triggered after the nodeCount config got changed.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetNodeCount(value, oldValue) {
        this.isCanvasReady && this.sendScene()
    }

    /**
     * @summary Sends a scene and keeps `drawn` true only while the canvas shows it: false from the send on, then
     * the renderer's `whenDrawn` answer. A newer scene outruns an older answer, so only the latest one sets it.
     * @param {Object} scene
     * @returns {Promise<void>}
     * @protected
     */
    async drawScene(scene) {
        let me = this, sent = ++me.scenesSent, {renderer, windowId} = me;

        me.drawn = false;

        await renderer.setScene({...scene, windowId});

        // the renderer searched the focus again in the new scene: the list follows
        me.focused !== null && me.sendFocus();

        let drawn = await renderer.whenDrawn({windowId});

        if (!me.isDestroyed && sent === me.scenesSent) {
            me.drawn = drawn
        }
    }

    /**
     * @summary Eases the renderer's camera to a node of the scene.
     * @param {Number} index
     * @returns {Promise<void>}
     */
    flyTo(index) {
        return this.renderer.flyTo({index, windowId: this.windowId})
    }

    /**
     * @summary The renderer's stats: camera, drawing buffer, counts, labels, frames, context state.
     * @returns {Promise<Object>}
     */
    getStats() {
        return this.renderer.getStats({windowId: this.windowId})
    }

    /**
     * @summary Loses the renderer's context on purpose.
     * @returns {Promise<void>}
     */
    loseContext() {
        return this.renderer.loseContext({windowId: this.windowId})
    }

    /**
     * @summary A click that is no drag focuses the node under it, and one on empty ground ends the focus.
     * @param {Object} data
     */
    async onClick(data) {
        let me = this, {downAt} = me, position = me.getPointerPosition(data);

        if (!me.isCanvasReady || !position || downAt && Math.hypot(data.clientX - downAt.x, data.clientY - downAt.y) > 4) {
            return
        }

        let index = await me.renderer.pick({...position, windowId: me.windowId});

        me.isDestroyed || me.setState('focused', index < 0 ? null : index)
    }

    /**
     * @summary A double-click on empty ground returns to the fitted scene.
     * @param {Object} data
     */
    async onDoubleClick(data) {
        let me = this, position = me.getPointerPosition(data);

        if (!me.isCanvasReady || !position) return;

        let index = await me.renderer.pick({...position, windowId: me.windowId});

        if (!me.isDestroyed && index < 0) {
            me.renderer.frameScene({windowId: me.windowId})
        }
    }

    /**
     * @summary Keeps where the button went down, so a click can tell a drag, and forwards the press.
     * @param {Object} data
     */
    onMouseDown(data) {
        this.downAt = {x: data.clientX, y: data.clientY};
        super.onMouseDown(data)
    }

    /**
     * @summary Brings the renderer's context back.
     * @returns {Promise<void>}
     */
    restoreContext() {
        return this.renderer.restoreContext({windowId: this.windowId})
    }

    /**
     * @summary Sends the clustered scene: 100k nodes, a million edges, 64 clusters, drawn through the level of
     * detail. The arrays are typed, so the message copies memory instead of walking values.
     * @returns {Promise<void>}
     */
    sendClusteredScene() {
        return this.drawScene(createClusteredScene())
    }

    /**
     * @summary Sends `focused` to the renderer, which dims the rest, and puts its answer, the node and its neighbours,
     * into the state provider's `inFocus`. A newer focus outruns an older answer, so only the latest one lands.
     * @returns {Promise<void>}
     */
    async sendFocus() {
        let me = this, sent = ++me.focusesSent, {focused, windowId} = me;

        let answer = await me.renderer.setFocus(focused === null ? {windowId} : {depth: 1, nodes: [focused], windowId});

        if (!me.isDestroyed && sent === me.focusesSent) {
            me.setState('inFocus', Array.from(answer))
        }
    }

    /**
     * @summary Sends the demo scene for the current `nodeCount`.
     * @returns {Promise<void>}
     */
    sendScene() {
        return this.drawScene(createDemoScene(this.nodeCount))
    }

    /**
     * @summary Starts the renderer's level-of-detail lap.
     * @param {Number} [seconds=5] Per level
     * @returns {Promise<void>}
     */
    startLodLap(seconds = 5) {
        return this.renderer.startLodLap({seconds, windowId: this.windowId})
    }

    /**
     * @summary Renders the current scene as an image Blob at the requested pixel dimensions on the canvas worker.
     * @param {Object} [options={}]
     * @returns {Promise<Blob>}
     */
    toBlob(options = {}) {
        return this.renderer.toBlob({...options, windowId: this.windowId})
    }
}

export default Neo.setupClass(SceneCanvas);
