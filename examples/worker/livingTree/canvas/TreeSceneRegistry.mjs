import GraphSceneRegistry from '../../../../src/canvas/GraphSceneRegistry.mjs';
import TreeScene          from './TreeScene.mjs';

/**
 * @summary The entry of the canvas worker: whoever names windows here gets the living tree behind them.
 *
 * The engine's registry is a singleton, so its module exports the instance. This one extends the class of it.
 * @class Neo.examples.worker.livingTree.canvas.TreeSceneRegistry
 * @extends Neo.canvas.GraphSceneRegistry
 * @singleton
 */
class TreeSceneRegistry extends GraphSceneRegistry.constructor {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.livingTree.canvas.TreeSceneRegistry'
         * @protected
         */
        className: 'Neo.examples.worker.livingTree.canvas.TreeSceneRegistry',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * @returns {Neo.examples.worker.livingTree.canvas.TreeScene}
     * @protected
     */
    createMultiWindowInstance() {
        return Neo.create(TreeScene)
    }
}

export default Neo.setupClass(TreeSceneRegistry);
