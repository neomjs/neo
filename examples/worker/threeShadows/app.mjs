import Viewport            from './Viewport.mjs';
import {resolveStartTheme} from '../../../src/util/Theme.mjs';

/**
 * @summary Opens the studio at its native deployment URL, optionally restoring a shared carving.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    let config = Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config,
        params = new URLSearchParams(config.url.search);

    return Neo.app({
        mainView: {
            module     : Viewport,
            openingCode: params.get('shape'),
            openingHunt: params.get('play') === '1',
            shareBase  : config.url.href || config.url.base,
            theme      : resolveStartTheme(config)
        },
        name: 'Neo.examples.worker.threeShadows'
    })
};
