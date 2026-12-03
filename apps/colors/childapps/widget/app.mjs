import {resolveStartTheme} from '../../../../src/util/Theme.mjs';
import Viewport            from './view/Viewport.mjs';

/**
 * @summary Starts the widget shell in the scheme carried by its launch URL.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => Neo.app({
    appThemeFolder: 'colors',
    mainView      : {module: Viewport, theme: resolveStartTheme(Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config)},
    name          : 'ColorsWidget'
});
