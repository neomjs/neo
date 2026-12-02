import PopupViewport       from '../../src/desktop/PopupViewport.mjs';
import {resolveStartTheme} from '../../src/util/Theme.mjs';
import Viewport            from './view/Viewport.mjs';

/** @summary Boots either a studio with its own provider or the native host for its torn-out proof. */
export const onStart = () => {
    const windowId = Neo.bootingWindowId,
        config     = Neo.windowConfigs?.[windowId] || Neo.config,
        popup      = new URLSearchParams(config.url?.search).has('desktopPopup');
    return Neo.app({
        name    : popup ? 'UmbraProjection' : 'Umbra',
        windowId,
        mainView: {module: popup ? PopupViewport : Viewport, theme: resolveStartTheme(config)}
    });
};
