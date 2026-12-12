import {decodeSceneHash}   from './urlCodec.mjs';
import GravityViewport     from './Viewport.mjs';
import {resolveStartTheme} from '../../../src/util/Theme.mjs';

/**
 * @summary Opens the observatory in the requested theme.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    let config = Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config,
        url    = new URL(config.url.href);

    return Neo.app({
        mainView: {
            module      : GravityViewport,
            openingScene: decodeSceneHash(url.hash),
            theme       : resolveStartTheme(config)
        },
        name: 'Neo.examples.worker.gravityDesk'
    })
};
