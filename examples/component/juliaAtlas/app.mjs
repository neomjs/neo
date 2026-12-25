import JuliaViewport       from './JuliaViewport.mjs';
import {resolveStartTheme} from '../../../src/util/Theme.mjs';
import Viewport            from './Viewport.mjs';

export const onStart = () => {
    const
        config        = Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config,
        params        = new URLSearchParams(config.url?.search || ''),
        ownerWindowId = params.get('ownerWindowId'),
        isJuliaView   = params.get('view') === 'julia' && Boolean(ownerWindowId),
        theme         = resolveStartTheme(config);

    return Neo.app({
        mainView: isJuliaView ? {
            module: JuliaViewport,
            ownerWindowId,
            theme
        } : {
            module         : Viewport,
            openingLandmark: params.get('landmark') || 'rabbit',
            openingWalk    : params.get('walk') === '1',
            theme
        },
        name: 'Neo.examples.component.juliaAtlas'
    })
};
