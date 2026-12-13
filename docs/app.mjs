import Host                from './app/view/Host.mjs';
import {resolveStartTheme} from '../src/util/Theme.mjs';

export const onStart = () => {
    let config       = Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config,
        initialRoute = config.hash ?? Neo.config.hash ?? '';

    return Neo.app({
        mainView: {module: Host, initialRoute, theme: resolveStartTheme(config)},
        name    : 'Docs'
    })
};
