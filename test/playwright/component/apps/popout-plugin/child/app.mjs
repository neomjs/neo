import Viewport from '../../../../../../src/container/Viewport.mjs';

/**
 * @summary Empty `fit`-layout child viewport hosting moved items from {@link Neo.plugin.Popout}.
 * @class PopoutPluginChild.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='PopoutPluginChild.MainContainer'
         * @protected
         */
        className: 'PopoutPluginChild.MainContainer',
        /**
         * @member {Object} layout={ntype:'fit'}
         * @reactive
         */
        layout: {ntype: 'fit'}
    }
}

MainContainer = Neo.setupClass(MainContainer);

export const onStart = () => Neo.app({
    mainView: MainContainer,
    name    : 'PopoutPluginChild'
});
