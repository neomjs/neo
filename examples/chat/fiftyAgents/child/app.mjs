import Viewport            from '../../../../src/container/Viewport.mjs';
import {resolveStartTheme} from '../../../../src/util/Theme.mjs';

/**
 * @summary Boots an empty window. {@link Neo.chat.Container} moves the conversation of one agent in here.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    const windowId = Neo.bootingWindowId;

    return Neo.app({
        mainView: {
            layout: 'fit',
            module: Viewport,
            theme : resolveStartTheme(Neo.windowConfigs?.[windowId] || Neo.config)
        },
        name    : 'FiftyAgentsChild',
        windowId
    })
};
