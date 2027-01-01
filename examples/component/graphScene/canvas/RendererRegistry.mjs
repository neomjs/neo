import GraphSceneRegistry from '../../../../src/canvas/GraphSceneRegistry.mjs';
import InstanceRenderer   from './InstanceRenderer.mjs';

/**
 * @summary Example-specific {@link Neo.canvas.GraphSceneRegistry} subclass providing the demo's `nearStyle`
 * floor, `WEBGL_lose_context` controls, and `LOD lap` benchmark without placing demo controls in core.
 *
 * @class Neo.examples.component.graphScene.RendererRegistry
 * @extends Neo.canvas.GraphSceneRegistry
 * @singleton
 */
class RendererRegistry extends GraphSceneRegistry.constructor {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.graphScene.RendererRegistry'
         * @protected
         */
        className: 'Neo.examples.component.graphScene.RendererRegistry',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'loseContext',
                'restoreContext',
                'startLodLap'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * @summary Instantiates an {@link Neo.examples.component.graphScene.InstanceRenderer} per canvas.
     * @returns {Neo.examples.component.graphScene.InstanceRenderer}
     * @protected
     */
    createInstance() {
        return Neo.create(InstanceRenderer)
    }

    /**
     * @summary Simulates a WebGL2 context loss on `data.canvasId`.
     * @param {Object} data
     * @param {String} data.canvasId
     */
    loseContext(data) {
        this.getInstance(data)?.loseContext()
    }

    /**
     * @summary Restores a simulated WebGL2 context loss on `data.canvasId`.
     * @param {Object} data
     * @param {String} data.canvasId
     */
    restoreContext(data) {
        this.getInstance(data)?.restoreContext()
    }

    /**
     * @summary Starts the level-of-detail lap on `data.canvasId`.
     * @param {Object} data
     * @param {String} data.canvasId
     */
    startLodLap(data) {
        this.getInstance(data)?.startLodLap(data)
    }
}

export default Neo.setupClass(RendererRegistry);
