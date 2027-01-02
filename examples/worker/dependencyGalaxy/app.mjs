import Viewport            from './Viewport.mjs';
import {resolveStartTheme} from '../../../src/util/Theme.mjs';

export const onStart = () => Neo.app({
    mainView: {
        module: Viewport,
        theme : resolveStartTheme(
            Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config
        )
    },
    name: 'Neo.examples.worker.dependencyGalaxy'
});
