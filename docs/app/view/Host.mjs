import Container      from '../../../src/container/Base.mjs';
import HostController from './HostController.mjs';
import Viewport       from '../../../src/container/Viewport.mjs';

/**
 * @summary Routes between the legacy API Docs reader and the opt-in reference preview.
 * @class Docs.view.Host
 * @extends Neo.container.Viewport
 */
class Host extends Viewport {
    static config = {
        /**
         * @member {String} className='Docs.view.Host'
         * @protected
         */
        className: 'Docs.view.Host',
        /**
         * @member {String[]} baseCls
         */
        baseCls: ['neo-docs-host', 'neo-viewport'],
        /**
         * @member {Neo.controller.Component} controller
         * @protected
         */
        controller: HostController,
        /**
         * @summary Route snapshot from the booting window, before the worker seeds history.
         * @member {Object|String} initialRoute=''
         * @protected
         */
        initialRoute: '',
        /**
         * @member {Object[]} items
         */
        items: [{
            module   : Container,
            reference: 'reader-cards',
            flex     : 1,
            layout   : {ntype: 'card', activeIndex: null},
            items    : [{
                // Preserve the established Docs route and load its 16 MB member corpus only on demand.
                module: () => import('./MainContainer.mjs')
            }, {
                // The preview is independently lazy and owns only /reference/... routes.
                module: () => import('../preview/MainContainer.mjs')
            }]
        }],
        /**
         * @member {Object} layout
         */
        layout: {ntype: 'vbox', align: 'stretch'}
    }
}

export default Neo.setupClass(Host);
