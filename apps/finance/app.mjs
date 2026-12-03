import {resolveStartTheme}   from '../../src/util/Theme.mjs';
import Viewport              from './view/Viewport.mjs';
import ViewportController    from './view/ViewportController.mjs';
import ViewportStateProvider from './view/ViewportStateProvider.mjs';

/**
 * @summary Boots one market in each independent desk. A native tear-out renders an existing pane.
 * @returns {Neo.controller.Application}
 */
export function onStart() {
    const windowId = Neo.bootingWindowId,
          config   = Neo.windowConfigs?.[windowId] || Neo.config,
          vessel   = new URLSearchParams(config.url?.search).has('tearout');

    return Neo.app({
        name    : 'Finance', windowId,
        mainView: {
            module: Viewport, theme: resolveStartTheme(config), vessel,
            ...(!vessel && {controller: ViewportController, stateProvider: ViewportStateProvider})
        }
    })
}
