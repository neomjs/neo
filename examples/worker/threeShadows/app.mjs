import {resolveStartTheme} from '../../../src/util/Theme.mjs';
import Viewport            from './Viewport.mjs';

/** @summary Opens the studio at its native deployment URL, optionally restoring a shared carving. */
export const onStart = () => {
    let config = Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config,
        params = new URLSearchParams(config.url.search);
    return Neo.app({
        mainView: {
            module     : Viewport,
            theme      : resolveStartTheme(config),
            openingCode: params.get('shape'),
            openingHunt: params.get('play') === '1',
            shareBase  : config.url.href || config.url.base
        },
        name: 'Neo.examples.worker.threeShadows'
    });
};
