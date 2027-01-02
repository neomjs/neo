import Viewport from '../../../../src/container/Viewport.mjs';

/**
 * @summary Viewport of the SharedCovid map popup window, filled by the SharedWorker-driven main app.
 *
 * @class CovidMap.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='CovidMap.MainContainer'
         * @protected
         */
        className: 'SharedCovidMap.MainContainer',
        /**
         * @member {Object} layout={ntype:'fit'}
         * @reactive
         */
        layout: {ntype: 'fit'}
    }
}

export default Neo.setupClass(MainContainer);
