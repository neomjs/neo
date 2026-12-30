import GraphScene from '../../../../src/canvas/GraphScene.mjs';

/**
 * @summary The watcher's graph renderer: `Neo.canvas.GraphScene` as a canvas-worker singleton.
 * @class Neo.examples.worker.insideNeo.canvas.Renderer
 * @extends Neo.canvas.GraphScene
 * @singleton
 */
class Renderer extends GraphScene {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.insideNeo.canvas.Renderer'
         * @protected
         */
        className: 'Neo.examples.worker.insideNeo.canvas.Renderer',
        /**
         * A small floor keeps the lights visible together in the near look.
         * @member {Object} nearStyle={candidates: 160, fade: 1.25, floor: 6, width: 240}
         */
        nearStyle: {candidates: 160, fade: 1.25, floor: 6, width: 240},
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }
}

export default Neo.setupClass(Renderer);
