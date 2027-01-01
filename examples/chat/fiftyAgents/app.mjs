import MainContainer       from './MainContainer.mjs';
import {resolveStartTheme} from '../../../src/util/Theme.mjs';

/**
 * @summary Boots the night shift.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    const windowId = Neo.bootingWindowId;

    return Neo.app({
        mainView: {
            module: MainContainer,
            theme : resolveStartTheme(Neo.windowConfigs?.[windowId] || Neo.config)
        },
        name    : 'Neo.examples.chat.fiftyAgents',
        windowId
    })
};
