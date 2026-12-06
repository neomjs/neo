import {resolveStartTheme} from '../../../src/util/Theme.mjs';
import Viewport            from './Viewport.mjs';
import {decodeRoll}        from './roll.mjs';

/** @summary Threads the visitor's edition into a new instrument at this deployment's own URL. */
export const onStart = () => {
    let config = Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config,
        params = new URLSearchParams(config.url.search);
    return Neo.app({
        name    : 'Neo.examples.worker.paperMusicBox',
        mainView: {
            module     : Viewport,
            theme      : resolveStartTheme(config),
            openingRoll: decodeRoll(params.get('roll')),
            shareBase  : config.url.href || config.url.base
        }
    });
};
