import BaseViewport        from '../../../src/container/Viewport.mjs';
import MainContainer       from '../preview/MainContainer.mjs';
import {resolveStartTheme} from '../../../src/util/Theme.mjs';

/**
 * @summary The API reference as an app of its own, for a workspace that opens the Engine's Docs.
 *
 * A workspace keeps no copy of the Docs app. Its `docs/app.mjs` imports this module from the installed package:
 *
 *     import Viewport from '../node_modules/neo.mjs/docs/app/view/Viewport.mjs';
 *
 *     export const onStart = () => Neo.app({mainView: Viewport, name: 'Docs'});
 *
 * That line stays in created workspaces for years, so this path is a contract: what the view contains may change,
 * where it lives may not.
 * @class Docs.view.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Docs.view.Viewport'
         * @protected
         */
        className: 'Docs.view.Viewport',
        /**
         * @member {String[]} baseCls=['neo-docs-viewport','neo-viewport']
         */
        baseCls: ['neo-docs-viewport', 'neo-viewport'],
        /**
         * @member {Object[]} items
         */
        items: [{module: MainContainer}],
        /**
         * @member {Object} layout={ntype:'fit'}
         */
        layout: {ntype: 'fit'}
    }

    /**
     * @summary Starts in the theme the URL or the visitor's system asks for, so a workspace's entry stays two lines.
     * @param {Object} config
     */
    construct(config={}) {
        config.theme ??= resolveStartTheme(Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config);

        super.construct(config)
    }
}

export default Neo.setupClass(Viewport);
