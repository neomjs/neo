import {resolveStartTheme} from '../../../src/util/Theme.mjs';
import Viewport            from './Viewport.mjs';

export const onStart = () => {
    let config = Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config,
        params = new URL(config.url.href).searchParams,
        isMain = !params.has('desk');

    return Neo.app({
        mainView: {
            module     : Viewport,
            initialRepo: isMain ? (params.get('repo') || null) : null,
            isMain,
            theme      : resolveStartTheme(config)
        },
        name: 'Neo.examples.worker.livingTree'
    })
};
