import BaseViewport   from '../Viewport.mjs';
import GuideContainer from './GuideContainer.mjs';

/**
 * @summary The sales pipeline with a guide for asking the browser about its deals.
 *
 * The document around this view shares its Store through `webMcp: 'read'`. The board itself is the ordinary one.
 *
 * @class Neo.examples.board.salesPipeline.browserReads.Viewport
 * @extends Neo.examples.board.salesPipeline.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.board.salesPipeline.browserReads.Viewport'
         * @protected
         */
        className: 'Neo.examples.board.salesPipeline.browserReads.Viewport'
    }

    /**
     * @summary Places the guide between the toolbar and the board.
     */
    onConstructed() {
        let me = this;

        super.onConstructed();
        me.insert(1, {module: GuideContainer, flex: 'none'})
    }
}

export default Neo.setupClass(Viewport);
