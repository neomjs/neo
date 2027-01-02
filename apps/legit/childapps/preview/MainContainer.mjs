import Viewport from '../../../../src/container/Viewport.mjs';

/**
 * @summary Viewport of the Legit app's preview window, an empty shell which receives the rendered preview when it is popped out.
 *
 * @class LivePreview.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='LivePreview.MainContainer'
         * @protected
         */
        className: 'LivePreview.MainContainer',
        /**
         * @member {Object} layout={ntype:'fit'}
         * @reactive
         */
        layout: {ntype: 'fit'}
    }
}

export default Neo.setupClass(MainContainer);
