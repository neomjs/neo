import {resolveStartTheme} from '../../../src/util/Theme.mjs';
import Viewport            from './Viewport.mjs';

export const onStart = () => {
    const
        config = Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config,
        params = new URLSearchParams(config.url?.search || '');

    return Neo.app({
        mainView: {
            module         : Viewport,
            openingLandmark: params.get('landmark') || 'rabbit',
            openingWalk    : params.get('walk') === '1',
            theme          : resolveStartTheme(config)
        },
        name: 'Neo.examples.component.juliaAtlas'
    })
};
