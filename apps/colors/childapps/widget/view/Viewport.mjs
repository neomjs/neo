import BaseViewport from '../../../../../src/container/Viewport.mjs';

/**
 * @summary Viewport of the Colors app's widget window, an empty shell which receives a detached grid or chart.
 *
 * @class ColorsWidget.view.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='ColorsWidget.view.Viewport'
         * @protected
         */
        className: 'ColorsWidget.view.Viewport'
    }
}

export default Neo.setupClass(Viewport);
