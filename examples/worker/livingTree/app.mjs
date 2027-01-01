import {resolveStartTheme} from '../../../src/util/Theme.mjs';
import Viewport            from './Viewport.mjs';

export const onStart = () => {
    let config = Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config;

    return Neo.app({
        mainView: {
            module: Viewport,
            isMain: !new URL(config.url.href).searchParams.has('desk'),
            theme : resolveStartTheme(config)
        },
        name: 'Neo.examples.worker.livingTree'
    })
};
