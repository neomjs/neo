import Viewport            from './Viewport.mjs';
import {decodeRoll}        from './roll.mjs';
import {resolveStartTheme} from '../../../src/util/Theme.mjs';

/**
 * @summary Threads the visitor's edition into a new instrument at this deployment's own URL.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    let config = Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config,
        params = new URLSearchParams(config.url.search);

    return Neo.app({
        mainView: {
            module     : Viewport,
            openingRoll: decodeRoll(params.get('roll')),
            shareBase  : config.url.href || config.url.base,
            theme      : resolveStartTheme(config)
        },
        name: 'Neo.examples.worker.paperMusicBox'
    })
};
