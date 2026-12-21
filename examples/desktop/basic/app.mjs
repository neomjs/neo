import PopupViewport   from '../../../src/desktop/PopupViewport.mjs';
import Viewport        from './Viewport.mjs';
import {getStartTheme} from '../../../src/util/Theme.mjs';

/**
 * @summary Starts the desktop or its popup host in the theme this window paints first, which the App worker resolves
 * from the `?theme=` a popup carries.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    const
        windowId = Neo.bootingWindowId,
        config   = Neo.windowConfigs?.[windowId] || Neo.config,
        theme    = getStartTheme(config),
        popup    = Boolean(new URLSearchParams(config.url?.search).get('desktopPopup'));

    return Neo.app({
        mainView: {module: popup ? PopupViewport : Viewport, theme},
        name    : popup ? 'DesktopBasicPopup' : 'DesktopBasic',
        windowId
    })
};
