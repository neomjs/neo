import {resolveStartTheme} from '../../../src/util/Theme.mjs';
import Viewport            from './Viewport.mjs';

export const onStart = () => {
    const config = Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config,
          params = new URLSearchParams(config.url.search);
    return Neo.app({
        mainView: {module: Viewport, theme: resolveStartTheme(config),
            openingMode : params.get('view') === 'helix' ? 'helix' : 'gallery',
            openingPaper: Number(params.get('paper')) || 83},
        name: 'Neo.examples.component.marblingRoom'
    })
};
