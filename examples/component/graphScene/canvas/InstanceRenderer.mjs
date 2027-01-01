import Renderer from './Renderer.mjs';

/**
 * @summary Non-singleton subclass of {@link Neo.examples.component.graphScene.Renderer} so each canvas
 * registered through {@link Neo.examples.component.graphScene.RendererRegistry} owns its own instance.
 *
 * @class Neo.examples.component.graphScene.InstanceRenderer
 * @extends Neo.examples.component.graphScene.Renderer
 */
class InstanceRenderer extends Renderer.constructor {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.graphScene.InstanceRenderer'
         * @protected
         */
        className: 'Neo.examples.component.graphScene.InstanceRenderer',
        /**
         * @member {Boolean} singleton=false
         * @protected
         */
        singleton: false
    }
}

export default Neo.setupClass(InstanceRenderer);
