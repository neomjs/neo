import {resolveStartTheme} from '../../src/util/Theme.mjs';
import Viewport            from './view/Viewport.mjs';

/**
 * @summary Starts each dashboard in the scheme requested by its own window.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => Neo.app({
    mainView: {module: Viewport, theme: resolveStartTheme(Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config)},
    name    : 'Colors'
});
