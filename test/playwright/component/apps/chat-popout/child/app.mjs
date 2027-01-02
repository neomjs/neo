import Viewport from '../../../../../../src/container/Viewport.mjs';

/**
 * @summary Empty `fit`-layout child viewport hosting a detached {@link Neo.chat.Container} body.
 * @class ChatPopoutChild.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='ChatPopoutChild.MainContainer'
         * @protected
         */
        className: 'ChatPopoutChild.MainContainer',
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
    name    : 'ChatPopoutChild'
});
