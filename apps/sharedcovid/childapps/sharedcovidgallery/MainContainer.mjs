import Viewport from '../../../../src/container/Viewport.mjs';

/**
 * @summary Viewport of the SharedCovid gallery popup window, filled by the SharedWorker-driven main app.
 *
 * @class SharedCovidGallery.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='SharedCovidGallery.MainContainer'
         * @protected
         */
        className: 'SharedCovidGallery.MainContainer',
        /**
         * @member {Object} layout={ntype:'fit'}
         * @reactive
         */
        layout: {ntype: 'fit'}
    }
}

export default Neo.setupClass(MainContainer);
