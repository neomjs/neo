import {resolveStartTheme} from '../../src/util/Theme.mjs';
import Viewport            from './Viewport.mjs';

/**
 * @summary Mounts one watch in the opener. A tear-out window is a render target for an existing pane.
 * @returns {Neo.controller.Application}
 */
export function onStart() {
    const windowId = Neo.bootingWindowId,
          config   = Neo.windowConfigs?.[windowId] || Neo.config;

    return Neo.app({
        name    : 'Tidewatch', windowId,
        mainView: {module: Viewport, theme: resolveStartTheme(config)}
    })
}
