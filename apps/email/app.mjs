import {resolveStartTheme} from '../../src/util/Theme.mjs';
import Viewport            from './view/Viewport.mjs';

/**
 * @summary Starts Email in the palette requested by the current window, including under a SharedWorker.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => Neo.app({
    mainView: {module: Viewport, theme: resolveStartTheme(Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config)},
    name    : 'Email'
});
