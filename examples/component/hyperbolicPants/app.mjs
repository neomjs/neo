import {resolveStartTheme} from '../../../src/util/Theme.mjs';
import Viewport            from './Viewport.mjs';

export const onStart = () => {
    const config = Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config;

    return Neo.app({
        mainView: {
            module: Viewport,
            theme : resolveStartTheme(config)
        },
        name: 'Neo.examples.component.hyperbolicPants'
    })
};
